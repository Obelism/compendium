// Shared with the web client: only type imports of other shared files
import type { Field } from './field-types'

export type SyncProject = {
	id: string
	slug: string
	name: string
	description: string
	status: 'active' | 'archived'
	parent_id: string | null
	created_at: string
	updated_at: string
}

export type SyncFolder = {
	id: string
	project_id: string
	parent_id: string | null
	name: string
	description: string
	position: number
	created_at: string
	updated_at: string
}

export type SyncCollection = {
	id: string
	project_id: string
	folder_id: string | null
	name: string
	description: string
	fields: Field[]
	version: number
	created_at: string
	updated_at: string
}

// Data URIs
export type Logo = { light: string; dark: string | null }

export type SyncSnapshot =
	| { unchanged: true; digest: string }
	| {
			unchanged?: never
			digest: string
			projects: SyncProject[]
			folders: SyncFolder[]
			collections: SyncCollection[]
			// [id, version, stamp] of every document, archived included. Refetch
			// when either differs: a restored backup can reuse version numbers
			documents: [string, number, string][]
			logo: Logo | null
	  }

export type SyncDocument = {
	id: string
	project_id: string
	folder_id: string | null
	collection_id: string | null
	title: string
	body: string
	// As stored, keyed by field id: may hold values the fields now hide
	properties: Record<string, unknown>
	tags: string[]
	version: number
	created_by: string
	updated_by: string
	created_at: string
	updated_at: string
	archived_at: string | null
	source: 'web' | 'mcp'
	stamp: string
	// The token sent with this version's write, on the user's own writes only
	write_id: string | null
}

export type SyncDocuments = {
	documents: SyncDocument[]
	// Exist but did not fit: ask again. Ids in neither list are unknown
	pending: string[]
}
