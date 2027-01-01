import {
	isForeignKeyViolation,
	isUniqueViolation,
	nameKey,
	newId,
	now,
	type Context,
} from './context'
import { fail, tally } from './errors'
import * as L from './limits'
import { folderChainOf } from './query-core'
import { getProject, type ProjectRow } from './projects'
import * as s from './schemas'

export type FolderRow = {
	id: string
	project_id: string
	parent_id: string | null
	name: string
	name_key: string
	description: string
	position: number
}

export type FolderTree = Awaited<ReturnType<typeof loadFolders>>

const splitPath = (path: string) =>
	path
		.split('/')
		.map((segment) => segment.trim())
		.filter(Boolean)

const pathIn = (byId: Map<string, FolderRow>, id: string | null) =>
	folderChainOf(byId, id)
		.map((row) => row.name)
		.join('/')

// Paths across projects in one query
export async function folderPaths(ctx: Context, projectIds: string[]) {
	const { results } = await ctx.db
		.prepare(
			'SELECT * FROM folders WHERE project_id IN (SELECT value FROM json_each(?))',
		)
		.bind(JSON.stringify([...new Set(projectIds)]))
		.all<FolderRow>()
	const byId = new Map(results.map((row) => [row.id, row]))
	return (id: string | null) => pathIn(byId, id) || null
}

export async function loadFolders(ctx: Context, project: ProjectRow) {
	const { results: rows } = await ctx.db
		.prepare(
			'SELECT * FROM folders WHERE project_id = ? ORDER BY position, name_key',
		)
		.bind(project.id)
		.all<FolderRow>()
	const byId = new Map(rows.map((row) => [row.id, row]))

	const ancestors = (id: string | null) => folderChainOf(byId, id)
	const path = (id: string | null) => pathIn(byId, id)

	const child = (parentId: string | null, name: string) =>
		rows.find(
			(row) => row.parent_id === parentId && row.name_key === nameKey(name),
		)

	const resolve = (ref: string): FolderRow => {
		const direct = byId.get(ref)
		if (direct) return direct
		let found: FolderRow | undefined
		for (const segment of splitPath(ref)) {
			found = child(found?.id ?? null, segment)
			if (!found) break
		}
		return (
			found ??
			fail('not_found', `No folder "${ref}" in project "${project.slug}"`)
		)
	}

	return { rows, byId, ancestors, path, child, resolve }
}

// "" and undefined are the project root
export const folderIdFor = (
	tree: FolderTree,
	ref: string | undefined,
): string | null => (ref && splitPath(ref).length ? tree.resolve(ref).id : null)

// Folder ?1 and its ancestors
const UP = `WITH RECURSIVE up(id, parent_id) AS (
	SELECT id, parent_id FROM folders WHERE id = ?1
	UNION SELECT f.id, f.parent_id FROM folders f JOIN up ON f.id = up.parent_id
)`
// 0 for the root
const DEPTH = `(${UP} SELECT COUNT(*) FROM up)`

const output = (tree: FolderTree, row: FolderRow) => ({
	id: row.id,
	path: tree.path(row.id),
	name: row.name,
	description: row.description,
	position: row.position,
})

const tooDeep = () =>
	fail('too_deep', `Folders nest at most ${L.MAX_DEPTH} levels`)

const taken = (name: string) =>
	fail('name_taken', `A folder named "${name}" already exists there`)

export async function createFolder(ctx: Context, input: unknown) {
	const data = s.parse(s.createFolder, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const segments = splitPath(data.path).map((segment) =>
		s.parse(s.folderName, segment),
	)
	if (!segments.length) fail('invalid_input', 'path: empty')

	let parentId = folderIdFor(tree, data.parent)
	if (tree.ancestors(parentId).length + segments.length > L.MAX_DEPTH) tooDeep()

	let index = 0
	for (; index < segments.length; index++) {
		const existing = tree.child(parentId, segments[index] as string)
		if (!existing) break
		parentId = existing.id
	}
	const missing = segments.slice(index)
	if (!missing.length) taken(segments.at(-1) as string)

	const at = now()
	let id = ''
	const statements = missing.map((name, i) => {
		const parent = i === 0 ? parentId : id
		id = newId()
		const siblings = tree.rows.filter((row) => row.parent_id === parent)
		const position = Math.max(-1, ...siblings.map((row) => row.position)) + 1
		// Conditional so a concurrent move of the parent cannot exceed the limit
		return ctx.db
			.prepare(
				`INSERT INTO folders (id, project_id, parent_id, name, name_key, description, position, created_at, updated_at)
				SELECT ?2, ?3, ?1, ?4, ?5, ?6, ?7, ?8, ?8 WHERE ${DEPTH} < ${L.MAX_DEPTH}`,
			)
			.bind(
				parent,
				id,
				project.id,
				name,
				nameKey(name),
				i === missing.length - 1 ? (data.description ?? '') : '',
				position,
				at,
			)
	})
	try {
		const results = await ctx.db.batch(statements)
		if (results.some((result) => !result.meta.changes)) tooDeep()
	} catch (error) {
		if (isUniqueViolation(error)) taken(missing[0] as string)
		if (isForeignKeyViolation(error)) tooDeep()
		throw error
	}
	const fresh = await loadFolders(ctx, project)
	return output(fresh, fresh.byId.get(id) as FolderRow)
}

export async function updateFolder(ctx: Context, input: unknown) {
	const data = s.parse(s.updateFolder, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const folder = tree.resolve(data.folder)
	const moving = data.parent !== undefined
	const parentId = moving ? folderIdFor(tree, data.parent) : null

	// One statement, so two concurrent moves cannot create a cycle. Only passed
	// columns are written: the rest may have changed since they were read.
	const statement = ctx.db
		.prepare(
			`UPDATE folders SET parent_id = CASE WHEN ?3 THEN ?1 ELSE parent_id END,
				name = COALESCE(?4, name), name_key = COALESCE(?5, name_key),
				description = COALESCE(?6, description), position = COALESCE(?7, position), updated_at = ?8
			WHERE id = ?2 AND (NOT ?3 OR parent_id IS ?1 OR (
				NOT EXISTS (${UP} SELECT 1 FROM up WHERE id = ?2)
				AND ${DEPTH} + (
					WITH RECURSIVE down(id, level) AS (
						SELECT ?2, 1
						UNION SELECT f.id, down.level + 1 FROM folders f JOIN down ON f.parent_id = down.id WHERE down.level <= ${L.MAX_DEPTH}
					) SELECT MAX(level) FROM down
				) <= ${L.MAX_DEPTH}
			))`,
		)
		.bind(
			parentId,
			folder.id,
			moving ? 1 : 0,
			data.name ?? null,
			data.name ? nameKey(data.name) : null,
			data.description ?? null,
			data.position ?? null,
			now(),
		)
	let changes: number
	try {
		changes = (await statement.run()).meta.changes
	} catch (error) {
		if (isUniqueViolation(error)) taken(data.name ?? folder.name)
		throw error
	}
	const fresh = await loadFolders(ctx, project)
	if (!changes) {
		if (fresh.ancestors(parentId).some((row) => row.id === folder.id)) {
			fail('cycle', 'A folder cannot be moved into itself or its subfolders')
		}
		tooDeep()
	}
	return output(fresh, fresh.byId.get(folder.id) as FolderRow)
}

export async function deleteFolder(ctx: Context, input: unknown) {
	const data = s.parse(s.folderOnly, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const folder = tree.resolve(data.folder)
	const path = tree.path(folder.id)

	try {
		await ctx.db
			.prepare('DELETE FROM folders WHERE id = ?')
			.bind(folder.id)
			.run()
	} catch (error) {
		if (!isForeignKeyViolation(error)) throw error
		const counts = await ctx.db
			.prepare(
				`SELECT
					(SELECT COUNT(*) FROM folders WHERE parent_id = ?1) AS folders,
					(SELECT COUNT(*) FROM collections WHERE folder_id = ?1) AS collections,
					(SELECT COUNT(*) FROM documents WHERE folder_id = ?1 AND archived_at IS NULL) AS documents,
					(SELECT COUNT(*) FROM documents WHERE folder_id = ?1 AND archived_at IS NOT NULL) AS archived`,
			)
			.bind(folder.id)
			.first<Record<string, number>>()
		const holds = tally(
			[counts?.folders, 'folder'],
			[counts?.collections, 'collection'],
			[counts?.documents, 'page'],
			[counts?.archived, 'archived page'],
		)
		fail(
			'not_empty',
			`Folder "${path}" still holds ${holds}. First move its pages elsewhere, and move or delete its folders and collections.${counts?.archived ? ' Archiving a page leaves it in its folder.' : ''}`,
			{ counts },
		)
	}
	return { deleted: path }
}
