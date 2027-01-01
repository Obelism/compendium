import { collectionOutput, type CollectionRow } from './collections'
import type { Context } from './context'
import { listDocuments } from './documents'
import { folderPaths, loadFolders } from './folders'
import * as L from './limits'
import { getProject } from './projects'
import * as s from './schemas'

async function load(ctx: Context, input: unknown) {
	const data = s.parse(s.projectOnly, input)
	const row = await getProject(ctx, data.project)
	const { id, parent_id, ...own } = row
	const parent = parent_id
		? await ctx.db
				.prepare('SELECT slug, name, description FROM projects WHERE id = ?')
				.bind(parent_id)
				.first<{ slug: string; name: string; description: string }>()
		: null
	const { results: subProjects } = await ctx.db
		.prepare(
			'SELECT slug, name, description, status FROM projects WHERE parent_id = ? ORDER BY status, slug',
		)
		.bind(id)
		.all<{ slug: string; name: string; description: string; status: string }>()
	const project = { ...own, parent: parent?.slug ?? null }
	const tree = await loadFolders(ctx, row)
	const { results: collections } = await ctx.db
		.prepare(
			`SELECT c.*, (SELECT COUNT(*) FROM documents d WHERE d.collection_id = c.id AND d.archived_at IS NULL) AS rows
			FROM collections c WHERE c.project_id = ? ORDER BY c.name_key LIMIT ?`,
		)
		.bind(id, L.TREE_COLLECTIONS_MAX + 1)
		.all<CollectionRow & { rows: number }>()
	const folders = tree.rows.map((folder) => ({
		id: folder.id,
		parentId: folder.parent_id,
		path: tree.path(folder.id),
		name: folder.name,
		description: folder.description,
		position: folder.position,
	}))
	return {
		id,
		project,
		...(parent && { parent }),
		...(subProjects.length && { sub_projects: subProjects }),
		folders: folders.slice(0, L.TREE_FOLDERS_MAX),
		collections: collections.slice(0, L.TREE_COLLECTIONS_MAX).map((c) => ({
			...collectionOutput(tree, c),
			rows: c.rows,
		})),
		truncated:
			folders.length > L.TREE_FOLDERS_MAX ||
			collections.length > L.TREE_COLLECTIONS_MAX,
	}
}

export async function projectOverview(ctx: Context, input: unknown) {
	const { id, ...base } = await load(ctx, input)
	const recent = await listDocuments(ctx, {
		project: base.project.slug,
		limit: L.RECENT_DOCUMENTS,
	})
	const { results } = await ctx.db
		.prepare(
			`SELECT d.id, r.source FROM documents d
			JOIN revisions r ON r.document_id = d.id AND r.version = d.version
			WHERE d.id IN (SELECT value FROM json_each(?))`,
		)
		.bind(JSON.stringify(recent.documents.map((d) => d.id)))
		.all<{ id: string; source: 'web' | 'mcp' }>()
	const sources = new Map(results.map((row) => [row.id, row.source]))
	return {
		...base,
		recent: recent.documents.map((d) => ({ ...d, source: sources.get(d.id) })),
	}
}

export async function projectTree(ctx: Context, input: unknown) {
	const { id, ...base } = await load(ctx, input)
	const { results } = await ctx.db
		.prepare(
			`SELECT id, title, folder_id AS folderId, updated_at FROM documents
			WHERE project_id = ? AND collection_id IS NULL AND archived_at IS NULL
			ORDER BY title COLLATE NOCASE LIMIT ?`,
		)
		.bind(id, L.TREE_DOCUMENTS_MAX + 1)
		.all<{
			id: string
			title: string
			folderId: string | null
			updated_at: string
		}>()
	return {
		...base,
		documents: results.slice(0, L.TREE_DOCUMENTS_MAX),
		truncated: base.truncated || results.length > L.TREE_DOCUMENTS_MAX,
	}
}

type RecentRow = {
	id: string
	title: string
	project: string
	project_id: string
	folder_id: string | null
	collection: string | null
	updated_at: string
	updated_by: string
	source: 'web' | 'mcp'
}

export async function recentDocuments(ctx: Context, input: unknown) {
	const { limit = L.RECENT_DEFAULT } = s.parse(s.recentDocuments, input)
	const { results } = await ctx.db
		.prepare(
			`SELECT d.id, d.title, p.slug AS project, d.project_id,
				COALESCE(d.folder_id, c.folder_id) AS folder_id, c.name AS collection,
				d.updated_at, d.updated_by, r.source
			FROM documents d
			JOIN projects p ON p.id = d.project_id
			JOIN revisions r ON r.document_id = d.id AND r.version = d.version
			LEFT JOIN collections c ON c.id = d.collection_id
			WHERE d.archived_at IS NULL AND p.status = 'active'
			ORDER BY d.updated_at DESC, d.id DESC LIMIT ?`,
		)
		.bind(limit)
		.all<RecentRow>()
	const path = await folderPaths(
		ctx,
		results.map((row) => row.project_id),
	)
	return {
		documents: results.map(({ project_id, folder_id, ...row }) => ({
			...row,
			folder: path(folder_id),
		})),
	}
}
