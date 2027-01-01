import { findCollection } from './collections'
import { nameKey, type Context } from './context'
import { fail } from './errors'
import { familyOf } from './family'
import { loadFolders, type FolderTree } from './folders'
import * as L from './limits'
import { getProject } from './projects'
import * as s from './schemas'
import { queryWords, SHARED_SLUG } from './shared'

// Only quoted word tokens reach FTS5, so user text cannot be a syntax error
export function ftsQuery(text: string): string {
	return queryWords(text)
		.map((token) => `"${token}"*`)
		.join(' ')
}

type Hit = {
	id: string
	title: string
	version: number
	project: string
	collection: string | null
	folder_id: string | null
	updated_at: string
	snippet: string
	in_props: string
	in_tags: string
}

// Matches are marked with control characters, so brackets in the text don't count
function bestSnippet(body: string, ...others: string[]) {
	const found = [body, ...others].find((text) => text.includes('\x01')) ?? body
	return found.replaceAll('\x01', '[').replaceAll('\x02', ']')
}

export async function search(ctx: Context, input: unknown) {
	const data = s.parse(s.search, input)
	const query = ftsQuery(data.text)
	const where = ['documents_fts MATCH ?', 'd.archived_at IS NULL']
	const binds: unknown[] = [query]

	const scoped = !!data.folder || !!data.collection
	if (!data.project && scoped) {
		fail('invalid_input', 'folder and collection need a project')
	}
	if (data.project) {
		const project = await getProject(ctx, data.project)
		const own = [project.id]
		if (data.include_related !== false && !scoped) {
			const family = await ctx.db
				.prepare(familyOf('?1'))
				.bind(project.id)
				.all<{ id: string }>()
			own.splice(0, 1, ...family.results.map((r) => r.id))
		}
		const inOwn = 'd.project_id IN (SELECT value FROM json_each(?))'
		if (data.include_shared !== false && !scoped) {
			where.push(`(${inOwn} OR p.slug = ?)`)
			binds.push(JSON.stringify(own), SHARED_SLUG)
		} else {
			where.push(inOwn)
			binds.push(JSON.stringify(own))
		}
		if (scoped) {
			const tree = await loadFolders(ctx, project)
			if (data.folder) {
				where.push(
					`COALESCE(d.folder_id, c.folder_id) IN (
						WITH RECURSIVE down(id) AS (
							SELECT ? UNION SELECT f.id FROM folders f JOIN down ON f.parent_id = down.id
						) SELECT id FROM down)`,
				)
				binds.push(tree.resolve(data.folder).id)
			}
			if (data.collection) {
				const found = await findCollection(ctx, project, data.collection, tree)
				where.push('d.collection_id = ?')
				binds.push(found.id)
			}
		}
	}
	if (!query) return { results: [], truncated: false }
	if (data.tags?.length) {
		// SQLite's lower() is ASCII only, so match the stored spellings here
		const { results } = await ctx.db
			.prepare(
				'SELECT DISTINCT value FROM documents, json_each(documents.tags)',
			)
			.all<{ value: string }>()
		for (const tag of data.tags) {
			const spellings = results
				.map((r) => r.value)
				.filter((value) => nameKey(value) === nameKey(tag))
			where.push(
				'EXISTS (SELECT 1 FROM json_each(d.tags) WHERE value IN (SELECT value FROM json_each(?)))',
			)
			binds.push(JSON.stringify(spellings))
		}
	}

	const limit = data.limit ?? L.SEARCH_DEFAULT
	const { results } = await ctx.db
		.prepare(
			`SELECT d.id, d.title, d.version, p.slug AS project, c.name AS collection,
				COALESCE(d.folder_id, c.folder_id) AS folder_id, d.updated_at,
				snippet(documents_fts, 1, char(1), char(2), '…', 16) AS snippet,
				snippet(documents_fts, 3, char(1), char(2), '…', 16) AS in_props,
				snippet(documents_fts, 2, char(1), char(2), '…', 16) AS in_tags
			FROM documents_fts
			JOIN documents d ON d.seq = documents_fts.rowid
			JOIN projects p ON p.id = d.project_id
			LEFT JOIN collections c ON c.id = d.collection_id
			WHERE ${where.join(' AND ')}
			ORDER BY bm25(documents_fts, 10.0, 1.0, 5.0, 2.0) LIMIT ?`,
		)
		.bind(...binds, limit + 1)
		.all<Hit>()

	const page = results.slice(0, limit)
	const trees = new Map<string, FolderTree>()
	for (const { project } of page) {
		if (!trees.has(project)) {
			trees.set(project, await loadFolders(ctx, await getProject(ctx, project)))
		}
	}
	return {
		results: page.map(({ folder_id, in_props, in_tags, ...row }) => ({
			...row,
			snippet: bestSnippet(row.snippet, in_props, in_tags),
			folder: trees.get(row.project)?.path(folder_id) || null,
		})),
		truncated: results.length > limit,
	}
}
