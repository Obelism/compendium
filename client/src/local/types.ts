// What the views answer, as the server's endpoints do. No DOM: the worker
// tests compare the two
import type { Field, Value } from '../../../src/service/field-types'
import type {
	Logo,
	SyncCollection,
	SyncDocument,
	SyncFolder,
	SyncProject,
} from '../../../src/service/sync-types'

export type Copy = {
	projects: SyncProject[]
	folders: SyncFolder[]
	collections: SyncCollection[]
	documents: ReadonlyMap<string, SyncDocument>
	// Missing in what an older version stored
	logo?: Logo | null
}

export type Project = {
	slug: string
	name: string
	description: string
	status: 'active' | 'archived'
	parent: string | null
}

export type Folder = {
	id: string
	parentId: string | null
	path: string
	name: string
	description: string
	position: number
}

export type Collection = {
	id: string
	name: string
	folder: string | null
	folderId: string | null
	description: string
	version: number
	fields: Field[]
	rows?: number
}

export type Tree = {
	project: Project
	parent?: { slug: string; name: string; description: string }
	sub_projects?: Omit<Project, 'parent'>[]
	folders: Folder[]
	collections: Collection[]
	documents: {
		id: string
		title: string
		folderId: string | null
		updated_at: string
	}[]
}

export type Summary = {
	id: string
	title: string
	folder: string | null
	collection: string | null
	updated_at: string
	updated_by: string
}

export type RecentSummary = Summary & { source: 'web' | 'mcp' }

export type Change = Summary & { project: string; source: 'web' | 'mcp' }

export type Doc = {
	id: string
	title: string
	version: number
	project: string
	folder: string | null
	folderId: string | null
	collection: { id: string; name: string; fields: Field[] } | null
	tags: string[]
	properties?: Record<string, Value>
	related?: Record<string, string>
	// Absent on a page that is not made yet
	created_by?: string
	created_at?: string
	updated_by: string
	updated_at: string
	archived_at: string | null
	body: string
}

export type Row = {
	id: string
	title: string
	version: number
	properties: Record<string, Value>
	tags: string[]
	updated_at: string
	updated_by: string
}
