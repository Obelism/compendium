import {
	byteLength,
	isForeignKeyViolation,
	isUniqueViolation,
	nameKey,
	newId,
	now,
	type Context,
} from './context'
import { fail, tally } from './errors'
import { reachableFrom } from './family'
import { buildFields, searchText, visibleValue, type Field } from './fields'
import { folderIdFor, loadFolders, type FolderTree } from './folders'
import * as L from './limits'
import { getProject, type ProjectRow } from './projects'
import * as s from './schemas'
import { own } from './shared'

export type CollectionRow = {
	id: string
	project_id: string
	folder_id: string | null
	name: string
	name_key: string
	description: string
	fields: string
	version: number
}

export const fieldsOf = (row: { fields: string }) =>
	JSON.parse(row.fields) as Field[]

export const collectionPath = (tree: FolderTree, row: CollectionRow) =>
	[tree.path(row.folder_id), row.name].filter(Boolean).join('/')

export async function findCollection(
	ctx: Context,
	project: ProjectRow,
	ref: string,
	tree?: FolderTree,
): Promise<CollectionRow> {
	const { results } = await ctx.db
		.prepare('SELECT * FROM collections WHERE project_id = ?')
		.bind(project.id)
		.all<CollectionRow>()
	const byId = results.find((row) => row.id === ref)
	if (byId) return byId

	const slash = ref.lastIndexOf('/')
	const key = nameKey(ref.slice(slash + 1).trim())
	let matches = results.filter((row) => row.name_key === key)
	const folders = tree ?? (await loadFolders(ctx, project))
	if (slash >= 0) {
		const folderId = folderIdFor(folders, ref.slice(0, slash))
		matches = matches.filter((row) => row.folder_id === folderId)
	}
	if (matches.length > 1) {
		const paths = matches.map((row) => collectionPath(folders, row))
		fail(
			'invalid_input',
			`Several collections are named "${ref}". Use an id or a path (root: "/Name"): ${paths.join(', ')}`,
		)
	}
	return (
		matches[0] ??
		fail('not_found', `No collection "${ref}" in project "${project.slug}"`)
	)
}

export const collectionOutput = (tree: FolderTree, row: CollectionRow) => ({
	id: row.id,
	name: row.name,
	folder: tree.path(row.folder_id) || null,
	folderId: row.folder_id,
	description: row.description,
	version: row.version,
	fields: fieldsOf(row),
})

function serializeFields(fields: Field[]): string {
	const json = JSON.stringify(fields)
	if (byteLength(json) > L.MAX_FIELDS_BYTES) {
		fail('too_large', 'The fields and their options are too large together')
	}
	return json
}

const stale = (message: string, currentVersion: number) =>
	fail('conflict', message, { current_version: currentVersion })

export async function getCollection(ctx: Context, input: unknown) {
	const data = s.parse(s.collectionOnly, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const row = await findCollection(ctx, project, data.collection, tree)
	return collectionOutput(tree, row)
}

async function checkTargets(
	ctx: Context,
	project: ProjectRow,
	fields: Field[],
	selfId: string,
	previous: Field[] = [],
) {
	// An unchanged target stays, also when the projects moved apart since
	const kept = new Set(
		previous.map((field) => `${field.id} ${field.targetCollectionId}`),
	)
	for (const field of fields) {
		const target = field.targetCollectionId
		if (!target || target === selfId) continue
		if (kept.has(`${field.id} ${target}`)) continue
		const found = await ctx.db
			.prepare(
				`SELECT 1 FROM collections c JOIN projects p ON p.id = c.project_id
				WHERE c.id = ?1 AND ${reachableFrom('?2')}`,
			)
			.bind(target, project.id)
			.first()
		if (!found) {
			fail(
				'invalid_input',
				`Field "${field.name}": no target collection "${target}" in this project, its parent, its sub-projects or shared`,
			)
		}
	}
}

const taken = (name: string) =>
	fail('name_taken', `A collection named "${name}" already exists there`)

export async function createCollection(ctx: Context, input: unknown) {
	const data = s.parse(s.createCollection, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const id = newId()
	const fields = buildFields(data.fields ?? [], [])
	await checkTargets(ctx, project, fields, id)
	try {
		await ctx.db
			.prepare(
				'INSERT INTO collections (id, project_id, folder_id, name, name_key, description, fields, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)',
			)
			.bind(
				id,
				project.id,
				folderIdFor(tree, data.folder),
				data.name,
				nameKey(data.name),
				data.description ?? '',
				serializeFields(fields),
				now(),
			)
			.run()
	} catch (error) {
		if (isUniqueViolation(error)) taken(data.name)
		throw error
	}
	return collectionOutput(tree, await findCollection(ctx, project, id, tree))
}

type Row = { seq: number; version: number; properties: string }

// Names what a schema change would hide, per field
async function lostValues(
	ctx: Context,
	rows: Row[],
	previous: Field[],
	next: Field[],
) {
	const losses: { field: string; change: string; documents: number }[] = []
	for (const old of previous) {
		const field = next.find((f) => f.id === old.id)
		const values = rows.flatMap((row) => {
			const value = visibleValue(
				old,
				own<unknown>(JSON.parse(row.properties), old.id),
			)
			return value === undefined ? [] : [value]
		})
		if (!values.length) continue

		let change = ''
		let affected = 0
		if (!field) {
			change = 'field removed'
			affected = values.length
		} else if (field.type !== old.type) {
			change = `type ${old.type} to ${field.type}`
			affected = values.length
		} else if (old.options) {
			const removed = old.options.filter((o) => !field.options?.includes(o))
			change = `options removed: ${removed.join(', ')}`
			affected = values.filter((v) =>
				[v].flat().some((item) => removed.includes(item as string)),
			).length
		} else if (
			field.targetCollectionId &&
			field.targetCollectionId !== old.targetCollectionId
		) {
			const outside = await ctx.db
				.prepare(
					`SELECT value FROM json_each(?) WHERE value NOT IN
					(SELECT id FROM documents WHERE collection_id = ?)`,
				)
				.bind(JSON.stringify(values.flat()), field.targetCollectionId)
				.all<{ value: string }>()
			const bad = new Set(outside.results.map((r) => r.value))
			change = 'relation target changed'
			affected = values.filter((v) =>
				(v as string[]).some((item) => bad.has(item)),
			).length
		}
		if (affected) losses.push({ field: old.name, change, documents: affected })
	}
	return losses
}

export async function updateCollection(ctx: Context, input: unknown) {
	const data = s.parse(s.updateCollection, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const current = await findCollection(ctx, project, data.collection, tree)
	if (data.fields && data.base_version === undefined) {
		fail(
			'invalid_input',
			`base_version is required with fields: the collection is at ${current.version}`,
		)
	}
	if (data.base_version && data.base_version !== current.version) {
		stale(
			`Stale base_version: the collection is now at version ${current.version}. Read it again and reapply your change.`,
			current.version,
		)
	}
	const previous = fieldsOf(current)
	const fields = data.fields ? buildFields(data.fields, previous) : previous
	if (data.fields)
		await checkTargets(ctx, project, fields, current.id, previous)

	const { results: rows } = await ctx.db
		.prepare(
			'SELECT seq, version, properties FROM documents WHERE collection_id = ?',
		)
		.bind(current.id)
		.all<Row>()
	if (data.fields && !data.force) {
		const losses = await lostValues(ctx, rows, previous, fields)
		if (losses.length) {
			const list = losses
				.map(
					(l) =>
						`"${l.field}" (${l.change}), documents affected: ${l.documents}`,
				)
				.join('; ')
			fail(
				'in_use',
				`This would hide values in use: ${list}. Pass force to apply anyway.`,
				{ losses },
			)
		}
	}

	const name = data.name ?? current.name
	const version = current.version + 1
	// Every document write bumps a version, so this differs if a row changed since
	const signature = rows.reduce((sum, row) => sum + row.version, rows.length)
	const statements = [
		ctx.db
			.prepare(
				`UPDATE collections SET name = ?1, name_key = ?2, description = ?3, folder_id = ?4, fields = ?5, version = ?6, updated_at = ?7
				WHERE id = ?8 AND version = ?9
				AND (SELECT COALESCE(SUM(version), 0) + COUNT(*) FROM documents WHERE collection_id = ?8) = ?10`,
			)
			.bind(
				name,
				nameKey(name),
				data.description ?? current.description,
				data.folder === undefined
					? current.folder_id
					: folderIdFor(tree, data.folder),
				serializeFields(fields),
				version,
				now(),
				current.id,
				current.version,
				signature,
			),
		...(data.fields ? rows : []).map((row) =>
			ctx.db
				.prepare(
					`UPDATE documents_fts SET props = ? WHERE rowid = ?
					AND EXISTS (SELECT 1 FROM collections WHERE id = ? AND version = ?)`,
				)
				.bind(
					searchText(fields, JSON.parse(row.properties)),
					row.seq,
					current.id,
					version,
				),
		),
	]
	let changes: number | undefined
	try {
		changes = (await ctx.db.batch(statements))[0]?.meta.changes
	} catch (error) {
		if (isUniqueViolation(error)) taken(name)
		throw error
	}
	if (!changes) {
		const latest = await findCollection(ctx, project, current.id, tree)
		stale(
			'The collection or its rows changed meanwhile; read it and retry',
			latest.version,
		)
	}
	return collectionOutput(
		tree,
		await findCollection(ctx, project, current.id, tree),
	)
}

export async function deleteCollection(ctx: Context, input: unknown) {
	const data = s.parse(s.collectionOnly, input)
	const project = await getProject(ctx, data.project)
	const collection = await findCollection(ctx, project, data.collection)

	const referrer = await ctx.db
		.prepare(
			`SELECT c.name FROM collections c, json_each(c.fields) f
			WHERE c.id <> ?1 AND json_extract(f.value, '$.targetCollectionId') = ?1 LIMIT 1`,
		)
		.bind(collection.id)
		.first<{ name: string }>()
	if (referrer) {
		fail(
			'in_use',
			`Collection "${referrer.name}" has a relation field targeting "${collection.name}"`,
		)
	}
	try {
		await ctx.db
			.prepare('DELETE FROM collections WHERE id = ?')
			.bind(collection.id)
			.run()
	} catch (error) {
		if (!isForeignKeyViolation(error)) throw error
		const counts = await ctx.db
			.prepare(
				`SELECT COUNT(*) FILTER (WHERE archived_at IS NULL) AS documents,
				COUNT(*) FILTER (WHERE archived_at IS NOT NULL) AS archived
				FROM documents WHERE collection_id = ?`,
			)
			.bind(collection.id)
			.first<{ documents: number; archived: number }>()
		fail(
			'not_empty',
			`Collection "${collection.name}" still holds ${tally([counts?.documents, 'row'], [counts?.archived, 'archived row'])}. To delete it, first move the rows to a folder or another collection.${counts?.archived ? ' Archiving a row leaves it in its collection.' : ''}`,
			{ counts },
		)
	}
	return { deleted: collection.name }
}
