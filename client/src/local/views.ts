// The server's read endpoints over the local copy
import { readableProperties, type Value } from '../../../src/service/fields'
import * as L from '../../../src/service/limits'
import {
	folderChainOf,
	pageLimit,
	relatedIds,
	rowOutput,
	selectRows,
	type Filter,
	type QueryRow,
} from '../../../src/service/query-core'
import {
	compareNocase,
	compareText,
	nameKey,
	SHARED_SLUG,
} from '../../../src/service/shared'
import type {
	SyncCollection,
	SyncDocument,
	SyncProject,
} from '../../../src/service/sync-types'
import type {
	Change,
	Collection,
	Copy,
	Doc,
	Project,
	RecentSummary,
	Row,
	Summary,
	Tree,
} from './types'

function group<T>(items: Iterable<T>, key: (item: T) => string) {
	const out = new Map<string, T[]>()
	for (const item of items) {
		const of = key(item)
		const found = out.get(of)
		if (found) found.push(item)
		else out.set(of, [item])
	}
	return out
}

function build(copy: Copy) {
	const folders = new Map(copy.folders.map((f) => [f.id, f]))
	const paths = new Map<string, string>()
	const path = (id: string | null): string => {
		if (!id) return ''
		let found = paths.get(id)
		if (found === undefined) {
			found = folderChainOf(folders, id)
				.map((f) => f.name)
				.join('/')
			paths.set(id, found)
		}
		return found
	}
	return {
		path,
		projects: new Map(copy.projects.map((p) => [p.id, p])),
		slugs: new Map(copy.projects.map((p) => [p.slug, p])),
		collections: new Map(copy.collections.map((c) => [c.id, c])),
		...documentsIndex(copy.documents),
	}
}

// The costly part, which a change to the structure alone leaves as it was
const grouped = new WeakMap<Copy['documents'], ReturnType<typeof groupAll>>()

const groupAll = (documents: Copy['documents']) => ({
	documents: group(documents.values(), (d) => d.project_id),
	rows: group(
		[...documents.values()].filter((d) => d.collection_id && !d.archived_at),
		(d) => d.collection_id as string,
	),
})

function documentsIndex(documents: Copy['documents']) {
	let found = grouped.get(documents)
	if (!found) grouped.set(documents, (found = groupAll(documents)))
	return found
}

const indexes = new WeakMap<Copy, ReturnType<typeof build>>()

function indexOf(copy: Copy) {
	let index = indexes.get(copy)
	if (!index) indexes.set(copy, (index = build(copy)))
	return index
}

const newest = (a: SyncDocument, b: SyncDocument) =>
	compareText(b.updated_at, a.updated_at) || compareText(b.id, a.id)

function publicProject(copy: Copy, row: SyncProject) {
	const { id: _, parent_id, ...rest } = row
	const parent = parent_id ? indexOf(copy).projects.get(parent_id) : undefined
	return { ...rest, parent: parent?.slug ?? null }
}

export function listProjects(copy: Copy): Project[] {
	const { projects } = indexOf(copy)
	const root = (p: SyncProject) =>
		(p.parent_id && projects.get(p.parent_id)) || p
	return [...copy.projects]
		.sort(
			(a, b) =>
				compareText(root(a).status, root(b).status) ||
				compareText(root(a).slug, root(b).slug) ||
				Number(!!a.parent_id) - Number(!!b.parent_id) ||
				compareText(a.status, b.status) ||
				compareText(a.slug, b.slug),
		)
		.map((row) => publicProject(copy, row))
}

function collectionOutput(copy: Copy, row: SyncCollection): Collection {
	return {
		id: row.id,
		name: row.name,
		folder: indexOf(copy).path(row.folder_id) || null,
		folderId: row.folder_id,
		description: row.description,
		version: row.version,
		fields: row.fields,
	}
}

const collectionsOf = (copy: Copy, projectId: string) =>
	copy.collections
		.filter((c) => c.project_id === projectId)
		.sort(
			(a, b) =>
				compareText(nameKey(a.name), nameKey(b.name)) ||
				compareText(a.folder_id ?? '', b.folder_id ?? ''),
		)

export function projectTree(copy: Copy, slug: string): Tree | undefined {
	const index = indexOf(copy)
	const project = index.slugs.get(slug)
	if (!project) return undefined
	const parent = project.parent_id
		? index.projects.get(project.parent_id)
		: undefined
	const subProjects = copy.projects
		.filter((p) => p.parent_id === project.id)
		.sort(
			(a, b) => compareText(a.status, b.status) || compareText(a.slug, b.slug),
		)
		.map(({ slug, name, description, status }) => ({
			slug,
			name,
			description,
			status,
		}))
	return {
		project: publicProject(copy, project),
		...(parent && {
			parent: {
				slug: parent.slug,
				name: parent.name,
				description: parent.description,
			},
		}),
		...(subProjects.length && { sub_projects: subProjects }),
		folders: copy.folders
			.filter((f) => f.project_id === project.id)
			.sort(
				(a, b) =>
					a.position - b.position ||
					compareText(nameKey(a.name), nameKey(b.name)) ||
					compareText(a.parent_id ?? '', b.parent_id ?? ''),
			)
			.map((f) => ({
				id: f.id,
				parentId: f.parent_id,
				path: index.path(f.id),
				name: f.name,
				description: f.description,
				position: f.position,
			})),
		collections: collectionsOf(copy, project.id).map((c) => ({
			...collectionOutput(copy, c),
			rows: index.rows.get(c.id)?.length ?? 0,
		})),
		documents: (index.documents.get(project.id) ?? [])
			.filter((d) => !d.collection_id && !d.archived_at)
			.sort(
				(a, b) =>
					compareNocase(a.title, b.title) ||
					compareText(a.updated_at, b.updated_at) ||
					compareText(a.id, b.id),
			)
			.map((d) => ({
				id: d.id,
				title: d.title,
				folderId: d.folder_id,
				updated_at: d.updated_at,
			})),
	}
}

// Where the page sits, which for a row is where its collection does
export function placeOf(copy: Copy, d: SyncDocument) {
	const index = indexOf(copy)
	const collection = d.collection_id
		? index.collections.get(d.collection_id)
		: undefined
	return {
		folder: index.path(d.folder_id ?? collection?.folder_id ?? null) || null,
		collection: collection?.name ?? null,
	}
}

const summary = (copy: Copy, d: SyncDocument): Summary => ({
	id: d.id,
	title: d.title,
	...placeOf(copy, d),
	updated_at: d.updated_at,
	updated_by: d.updated_by,
})

function documentsOf(copy: Copy, slug: string, archived: boolean) {
	const index = indexOf(copy)
	const project = index.slugs.get(slug)
	return ((project && index.documents.get(project.id)) ?? [])
		.filter((d) => !!d.archived_at === archived)
		.sort(newest)
}

const listed = (copy: Copy, d: SyncDocument) => ({
	...summary(copy, d),
	version: d.version,
	tags: d.tags,
	archived_at: d.archived_at,
})

// The "recent" of a project's overview
export function projectRecent(copy: Copy, slug: string): RecentSummary[] {
	return documentsOf(copy, slug, false)
		.slice(0, L.RECENT_DOCUMENTS)
		.map((d) => ({ ...listed(copy, d), source: d.source }))
}

export function archivedDocuments(copy: Copy, slug: string) {
	const all = documentsOf(copy, slug, true)
	return {
		documents: all.slice(0, L.LIST_MAX).map((d) => listed(copy, d)),
		truncated: all.length > L.LIST_MAX,
	}
}

export function recentDocuments(
	copy: Copy,
	limit = L.RECENT_DEFAULT,
): Change[] {
	const { projects } = indexOf(copy)
	return [...copy.documents.values()]
		.filter(
			(d) => !d.archived_at && projects.get(d.project_id)?.status === 'active',
		)
		.sort(newest)
		.slice(0, limit)
		.map((d) => ({
			...summary(copy, d),
			project: projects.get(d.project_id)?.slug ?? '',
			source: d.source,
		}))
}

// A project, its parent, its sub-projects and shared: where relations point
export function reachable(copy: Copy, slug: string) {
	const index = indexOf(copy)
	const project = index.slugs.get(slug)
	if (!project) return new Set<string>()
	const ids = new Set(
		copy.projects
			.filter(
				(p) =>
					p.id === project.id ||
					p.parent_id === project.id ||
					p.id === project.parent_id,
			)
			.map((p) => p.id),
	)
	const shared = index.slugs.get(SHARED_SLUG)
	if (shared) ids.add(shared.id)
	return ids
}

export function relationTargets(copy: Copy, slug: string) {
	const { projects } = indexOf(copy)
	const ids = reachable(copy, slug)
	const slugOf = (c: SyncCollection) => projects.get(c.project_id)?.slug ?? ''
	return copy.collections
		.filter((c) => ids.has(c.project_id))
		.sort(
			(a, b) =>
				compareText(slugOf(a), slugOf(b)) ||
				compareText(nameKey(a.name), nameKey(b.name)),
		)
		.slice(0, L.TREE_COLLECTIONS_MAX)
		.map((c) => ({ id: c.id, name: c.name, project: slugOf(c) }))
}

export function relationCandidates(
	copy: Copy,
	slug: string,
	collection?: string,
) {
	const index = indexOf(copy)
	return [...reachable(copy, slug)]
		.flatMap((id) =>
			(index.documents.get(id) ?? [])
				.filter(
					(d) =>
						!d.archived_at && (!collection || d.collection_id === collection),
				)
				.sort(newest)
				.slice(0, L.LIST_MAX),
		)
		.sort(newest)
		.map((d) => ({
			id: d.id,
			title: d.title,
			project: index.projects.get(d.project_id)?.slug ?? '',
		}))
}

function relatedTitles(
	copy: Copy,
	fields: SyncCollection['fields'],
	rows: Record<string, Value>[],
) {
	const titles = relatedIds(fields, rows).flatMap((id) => {
		const found = copy.documents.get(id)
		return found ? [[id, found.title] as const] : []
	})
	return titles.length ? Object.fromEntries(titles) : undefined
}

export function getDocument(copy: Copy, id: string) {
	const index = indexOf(copy)
	const row = copy.documents.get(id)
	const project = row && index.projects.get(row.project_id)
	if (!row || !project) return undefined
	const collection = row.collection_id
		? index.collections.get(row.collection_id)
		: undefined
	// Not here yet: the structure is older than the row
	if (row.collection_id && !collection) return undefined
	const fields = collection?.fields ?? []
	const properties = readableProperties(fields, row.properties)
	const related = relatedTitles(copy, fields, [properties])
	const location = collection
		? [index.path(collection.folder_id), collection.name]
		: [index.path(row.folder_id)]
	const doc = {
		id: row.id,
		title: row.title,
		version: row.version,
		project: project.slug,
		folder: index.path(collection?.folder_id ?? row.folder_id ?? null) || null,
		folderId: row.folder_id,
		collection: collection
			? { id: collection.id, name: collection.name, fields }
			: null,
		location: [project.slug, ...location].filter(Boolean).join('/'),
		tags: row.tags,
		...(collection && { properties }),
		...(related && { related }),
		created_by: row.created_by,
		updated_by: row.updated_by,
		created_at: row.created_at,
		updated_at: row.updated_at,
		archived_at: row.archived_at,
		body: row.body,
	}
	return doc satisfies Doc
}

export function queryCollection(
	copy: Copy,
	collectionId: string,
	query: {
		filters?: Filter[]
		sort?: { field: string; direction?: 'asc' | 'desc' }
		limit?: number
	},
) {
	const index = indexOf(copy)
	const collection = index.collections.get(collectionId)
	if (!collection) return undefined
	const { fields } = collection
	const rows = (index.rows.get(collectionId) ?? []).map((d): QueryRow => ({
		id: d.id,
		title: d.title,
		version: d.version,
		properties: d.properties,
		tags: d.tags,
		created_at: d.created_at,
		updated_at: d.updated_at,
		updated_by: d.updated_by,
	}))
	const { matches } = selectRows(fields, rows, query.filters, query.sort)
	const limit = pageLimit(query.limit, L.LIST_MAX)
	const page: Row[] = matches
		.slice(0, limit)
		.map(({ row }) => rowOutput(fields, row))
	const related = relatedTitles(
		copy,
		fields,
		page.map((row) => row.properties),
	)
	return {
		collection: collectionOutput(copy, collection),
		...(related && { related }),
		rows: page,
		total: matches.length,
		truncated: matches.length > limit,
	}
}

// Pages whose text links here, or whose relations point here
export function backlinks(copy: Copy, id: string) {
	const { projects, collections } = indexOf(copy)
	if (!copy.documents.has(id)) return undefined
	const link = `/d/${id}`
	const relates = (d: SyncDocument) =>
		!!d.collection_id &&
		!!collections.get(d.collection_id)?.fields.some((field) => {
			const value = d.properties[field.id]
			return (
				field.type === 'relation' && Array.isArray(value) && value.includes(id)
			)
		})
	const linking = [...copy.documents.values()]
		.filter(
			(d) =>
				!d.archived_at &&
				d.id !== id &&
				projects.has(d.project_id) &&
				(d.body.includes(link) || relates(d)),
		)
		.sort(newest)
	return {
		documents: linking.slice(0, L.BACKLINKS_MAX).map((d) => ({
			id: d.id,
			title: d.title,
			project: projects.get(d.project_id)?.slug ?? '',
			...placeOf(copy, d),
		})),
		truncated: linking.length > L.BACKLINKS_MAX,
	}
}
