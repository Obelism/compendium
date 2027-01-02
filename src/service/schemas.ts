import { z } from 'zod'
import { fail } from './errors'
import { FIELD_TYPES } from './field-types'
import { TOPICS } from '../guides'
import * as L from './limits'
import { ID_LENGTH, nameKey, TOKEN_LENGTH } from './shared'
import { TEMPLATE_COLLECTIONS } from './template'

export const folderName = z
	.string()
	.trim()
	.min(1)
	.max(L.MAX_NAME)
	.refine((value) => !/[/\p{Cc}]/u.test(value), 'No "/" or control characters')

const title = z.string().trim().min(1).max(L.MAX_TITLE)
const description = z.string().trim().max(L.MAX_DESCRIPTION)
const body = z.string().describe('Markdown')
const projectRef = z.string().min(1).describe('Project slug')
const folderRef = z
	.string()
	.describe('Folder path like "Architecture/Data", or folder id')
const collectionRef = z
	.string()
	.min(1)
	.describe('Collection name, "Folder/Name" path, or id')
const documentId = z.string().min(1).describe('Document id')
const tags = z.array(z.string().trim().min(1).max(L.MAX_TAG)).max(L.MAX_TAGS)
const properties = z
	.record(z.string(), z.unknown())
	.describe('Values by field name. null clears a field.')
const cursor = z.string().max(4000).optional()
const limit = z.number().int().min(1).max(L.LIST_MAX).optional()
const baseVersion = z
	.number()
	.int()
	.min(1)
	.describe('Version your change is based on')

// "__proto__" cannot be a key of the records values travel in
const RESERVED = ['title', 'tags', 'created_at', 'updated_at', '__proto__']

const field = z.object({
	id: z.string().max(40).optional().describe('Keep it to rename a field'),
	name: z
		.string()
		.trim()
		.min(1)
		.max(L.MAX_NAME)
		.refine(
			(value) => !RESERVED.includes(value.toLowerCase()),
			'Reserved field name',
		),
	type: z.enum(FIELD_TYPES),
	options: z
		.array(
			z
				.string()
				.trim()
				.min(1)
				.max(L.MAX_NAME)
				.refine((value) => !/\p{Cc}/u.test(value), 'No control characters'),
		)
		.max(L.MAX_OPTIONS)
		.optional()
		.describe('For select and multi_select'),
	targetCollectionId: z.string().optional().describe('For relation'),
})

export const noInput = z.object({})

export const guide = z.object({
	topic: z.enum(TOPICS).optional().describe('Omit to start'),
})

export const createProject = z.object({
	name: folderName,
	slug: z
		.string()
		.regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Lowercase letters, digits and hyphens')
		.max(50)
		.optional(),
	description: description.optional(),
	parent: z
		.string()
		.optional()
		.describe('Slug of the parent, to create a sub-project'),
	template: z
		.boolean()
		.optional()
		.describe(
			"Create the starter folders and collections from this knowledge base's settings (default true)",
		),
})

export const updateProject = z.object({
	project: projectRef,
	name: folderName.optional(),
	description: description.optional(),
	status: z.enum(['active', 'archived']).optional(),
	parent: z
		.string()
		.optional()
		.describe('Slug of the new parent; "" detaches. Omit to keep'),
})

export const projectOnly = z.object({ project: projectRef })

export const updateTemplate = z.object({
	folders: z
		.array(z.object({ name: folderName, description: description.default('') }))
		.max(L.MAX_TEMPLATE_FOLDERS)
		.superRefine((folders, issues) => {
			const seen = new Set<string>()
			for (const { name } of folders) {
				if (seen.has(nameKey(name))) {
					issues.addIssue({
						code: 'custom',
						message: `Two folders are named "${name}"`,
					})
				}
				seen.add(nameKey(name))
			}
		}),
	collections: z
		.array(z.enum(TEMPLATE_COLLECTIONS.map((c) => c.name)))
		.transform((names) => [...new Set(names)]),
})

export const createFolder = z.object({
	project: projectRef,
	path: z
		.string()
		.min(1)
		.max(1000)
		.describe('Path to create; missing parents are created'),
	parent: folderRef
		.optional()
		.describe('Folder the path is relative to (default: project root)'),
	description: description.optional().describe('What belongs in this folder'),
})

export const updateFolder = z.object({
	project: projectRef,
	folder: folderRef,
	name: folderName.optional(),
	description: description.optional(),
	parent: folderRef.optional().describe('New parent; "" moves to the root'),
	position: z.number().int().min(0).max(100_000).optional(),
})

export const folderOnly = z.object({ project: projectRef, folder: folderRef })

export const createCollection = z.object({
	project: projectRef,
	folder: folderRef.optional(),
	name: folderName,
	description: description.optional(),
	fields: z.array(field).max(L.MAX_FIELDS).optional(),
})

export const updateCollection = z.object({
	project: projectRef,
	collection: collectionRef,
	name: folderName.optional(),
	description: description.optional(),
	folder: folderRef.optional().describe('New folder; "" moves to the root'),
	base_version: baseVersion
		.optional()
		.describe('Collection version; required with fields'),
	fields: z
		.array(field)
		.max(L.MAX_FIELDS)
		.optional()
		.describe('The complete new field list'),
	force: z
		.boolean()
		.optional()
		.describe('Apply even though values in use get hidden'),
})

export const relationCandidates = z.object({
	project: projectRef,
	collection: z.string().optional(),
})

export const collectionOnly = z.object({
	project: projectRef,
	collection: collectionRef,
})

export const queryCollection = z.object({
	project: projectRef,
	collection: collectionRef,
	filters: z
		.array(
			z.object({
				field: z
					.string()
					.describe('Field name, or title, tags, created_at, updated_at'),
				op: z.enum([
					'eq',
					'neq',
					'contains',
					'in',
					'before',
					'after',
					'is_empty',
				]),
				value: z.unknown().optional(),
			}),
		)
		.max(20)
		.optional(),
	sort: z
		.object({
			field: z.string(),
			direction: z.enum(['asc', 'desc']).optional(),
		})
		.optional(),
	limit,
	cursor,
	include_body: z.boolean().optional(),
})

export const search = z.object({
	text: z.string().max(500),
	project: projectRef.optional(),
	folder: folderRef.optional().describe('Includes subfolders; needs project'),
	collection: collectionRef.optional().describe('Needs project'),
	tags: tags.optional(),
	include_shared: z.boolean().optional(),
	include_related: z
		.boolean()
		.optional()
		.describe("Parent's or sub-projects' documents too (default true)"),
	limit: z.number().int().min(1).max(L.SEARCH_MAX).optional(),
})

export const listDocuments = z.object({
	project: projectRef,
	folder: folderRef.optional().describe('"" for the project root'),
	collection: collectionRef.optional(),
	archived: z.boolean().optional().describe('List archived documents instead'),
	limit,
	cursor,
})

export const documentOnly = z.object({ id: documentId })

export const createDocument = z.object({
	project: projectRef,
	folder: folderRef.optional(),
	collection: collectionRef.optional(),
	title,
	body: body.optional(),
	properties: properties.optional(),
	tags: tags.optional(),
})

export const updateDocument = z.object({
	id: documentId,
	base_version: baseVersion,
	title: title.optional(),
	body: body.optional().describe('Full replacement; not together with edits'),
	edits: z
		.array(z.object({ old: z.string().min(1), new: z.string() }))
		.max(L.MAX_EDITS)
		.optional()
		.describe('Exact replacements; each old text must match once'),
	tags: tags.optional().describe('Replaces the whole list'),
	properties: properties
		.optional()
		.describe('Changes only the fields given; null clears one'),
})

export const idOf = (length: number) =>
	z.string().regex(new RegExp(`^[0-9a-z]{${length}}$`), 'Not a valid id')

// Web only: MCP keeps createDocument and updateDocument
export const createWebDocument = createDocument.extend({
	// Made by the client, so that sending it again creates nothing
	id: idOf(ID_LENGTH).optional(),
	write_id: idOf(TOKEN_LENGTH).optional(),
})

export const saveDocument = updateDocument.extend({
	autosave: z.boolean().optional(),
	write_id: idOf(TOKEN_LENGTH).optional(),
	// Refused unless the save with this write_id is the latest write
	after_write_id: idOf(TOKEN_LENGTH).optional(),
})

export const moveDocument = z.object({
	id: documentId,
	project: projectRef.optional().describe('Default: the current project'),
	folder: folderRef.optional().describe('"" for the project root'),
	collection: collectionRef.optional(),
	base_version: baseVersion.optional(),
})

export const revision = z.object({
	id: documentId,
	version: z.number().int().min(1),
})

export const restoreRevision = revision.extend({ base_version: baseVersion })

export const listRevisions = documentOnly.extend({
	limit: z.number().int().min(1).max(L.REVISIONS_MAX).optional(),
})

export const recentDocuments = z.object({
	limit: z.number().int().min(1).max(L.RECENT_MAX).optional(),
})

export const syncSnapshot = z.object({
	// The digest of the copy the client holds
	known: z.string().max(64).optional(),
})

export const syncDocuments = z.object({
	ids: z.array(z.string().min(1).max(40)).max(L.SYNC_IDS_MAX),
})

const IMAGE =
	/^data:image\/(?:png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
const base64 = (uri: string) => uri.slice(uri.indexOf(',') + 1)

const image = z
	.string()
	.refine(
		(uri) => IMAGE.test(uri) && base64(uri).length % 4 === 0,
		'Expected a PNG, JPEG, WebP or SVG image as a base64 data URI',
	)
	.refine(
		(uri) => {
			const data = base64(uri)
			const padding = data.length - data.replace(/=+$/, '').length
			return (data.length / 4) * 3 - padding <= L.MAX_LOGO_BYTES
		},
		'The image is larger than ' + L.MAX_LOGO_BYTES / 1024 + ' KB',
	)
	.nullable()

export const updateLogo = z
	.object({ light: image, dark: image })
	.refine((logo) => logo.light !== null || logo.dark === null, {
		path: ['dark'],
		message: 'A dark mode logo needs a logo',
	})

export function parse<T extends z.ZodType>(
	schema: T,
	input: unknown,
): z.output<T> {
	const result = schema.safeParse(input)
	if (result.success) return result.data
	const message = result.error.issues
		.slice(0, 5)
		.map((issue) => `${issue.path.join('.') || 'input'}: ${issue.message}`)
		.join('; ')
	return fail('invalid_input', message)
}
