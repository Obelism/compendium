import type { z } from 'zod'
import {
	collectionPath,
	fieldsOf,
	findCollection,
	type CollectionRow,
} from './collections'
import {
	byteLength,
	isForeignKeyViolation,
	isUniqueViolation,
	nameKey,
	newId,
	now,
	type Context,
} from './context'
import { decodeCursor, encodeCursor } from './cursor'
import { fail } from './errors'
import {
	findField,
	parseValue,
	readableProperties,
	searchText,
	type Field,
} from './fields'
import { reachableFrom } from './family'
import { folderIdFor, folderPaths, loadFolders } from './folders'
import * as L from './limits'
import { getProject } from './projects'
import { relatedTitles } from './relations'
import * as s from './schemas'
import { own, TOKEN_LENGTH } from './shared'

export type DocumentRow = {
	seq: number
	id: string
	project_id: string
	folder_id: string | null
	collection_id: string | null
	title: string
	body: string
	properties: string
	tags: string
	version: number
	write_id: string
	created_by: string
	updated_by: string
	created_at: string
	updated_at: string
	archived_at: string | null
}

type Content = {
	project_id: string
	folder_id: string | null
	collection_id: string | null
	title: string
	body: string
	properties: Record<string, unknown>
	tags: string[]
	archived_at: string | null
}

const contentOf = (row: DocumentRow): Content => ({
	project_id: row.project_id,
	folder_id: row.folder_id,
	collection_id: row.collection_id,
	title: row.title,
	body: row.body,
	properties: JSON.parse(row.properties),
	tags: JSON.parse(row.tags),
	archived_at: row.archived_at,
})

async function findDocument(ctx: Context, id: string): Promise<DocumentRow> {
	const row = await ctx.db
		.prepare('SELECT * FROM documents WHERE id = ?')
		.bind(id)
		.first<DocumentRow>()
	return row ?? fail('not_found', `No document "${id}"`)
}

async function collectionById(ctx: Context, id: string | null) {
	if (!id) return null
	return ctx.db
		.prepare('SELECT * FROM collections WHERE id = ?')
		.bind(id)
		.first<CollectionRow>()
}

function checkBody(body: string) {
	if (byteLength(body) > L.MAX_BODY_BYTES) {
		fail('too_large', `Body is larger than ${L.MAX_BODY_BYTES / 1024} KB`)
	}
}

const cleanTags = (tags: string[]) => [
	...new Map(tags.map((tag) => [nameKey(tag), tag])).values(),
]

function conflict(currentVersion: number): never {
	fail(
		'conflict',
		`Stale base_version: the document is now at version ${currentVersion}. Read it again and reapply your change.`,
		{ current_version: currentVersion },
	)
}

async function checkRelation(
	ctx: Context,
	projectId: string,
	field: Field,
	ids: string[],
) {
	const target = field.targetCollectionId ?? null
	const { results } = await ctx.db
		.prepare(
			`SELECT value FROM json_each(?1) WHERE value NOT IN (
				SELECT d.id FROM documents d JOIN projects p ON p.id = d.project_id
				WHERE ${reachableFrom('?2')} AND (?3 IS NULL OR d.collection_id = ?3)
			)`,
		)
		.bind(JSON.stringify(ids), projectId, target)
		.all<{ value: string }>()
	if (results.length) {
		const where = target
			? 'the target collection'
			: 'this project, its parent, its sub-projects or shared'
		fail(
			'invalid_input',
			`"${field.name}": not documents in ${where}: ${results.map((r) => r.value).join(', ')}`,
		)
	}
}

async function mergeProperties(
	ctx: Context,
	projectId: string,
	collection: CollectionRow | null,
	stored: Record<string, unknown>,
	input: Record<string, unknown> | undefined,
): Promise<Record<string, unknown>> {
	if (!input || !Object.keys(input).length) return stored
	if (!collection) {
		fail('invalid_input', 'Only documents in a collection have properties')
	}
	const fields = fieldsOf(collection)
	const next = { ...stored }
	const seen = new Set<string>()
	for (const [ref, raw] of Object.entries(input)) {
		const field = findField(fields, ref)
		if (seen.has(field.id)) {
			fail('invalid_input', `Field "${field.name}" is given twice`)
		}
		seen.add(field.id)
		const value = parseValue(field, raw)
		if (value === null) {
			// dropped by JSON.stringify
			next[field.id] = undefined
			continue
		}
		if (field.type === 'relation') {
			// Links made earlier stay, also when the projects moved apart since
			const kept = new Set([own(stored, field.id) ?? []].flat())
			const added = (value as string[]).filter((id) => !kept.has(id))
			await checkRelation(ctx, projectId, field, added)
		}
		next[field.id] = value
	}
	return next
}

// Keeps about one revision per window, and the last state of every session
const thinRevision = (
	ctx: Context,
	id: string,
	version: number,
	writeId: string,
) =>
	ctx.db
		.prepare(
			`DELETE FROM revisions WHERE document_id = ?1 AND version = ?2 AND source = 'web' AND author = ?3
				AND created_at < (
					SELECT strftime('%Y-%m-%dT%H:%M:%fZ', created_at, ?4) FROM revisions
					WHERE document_id = ?1 AND version < ?2 ORDER BY version DESC LIMIT 1
				)
				AND EXISTS (
					SELECT 1 FROM documents WHERE id = ?1 AND write_id = ?5
						AND revisions.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', documents.updated_at, ?6)
				)`,
		)
		.bind(
			id,
			version,
			ctx.author,
			`+${L.AUTOSAVE_WINDOW_MINUTES} minutes`,
			writeId,
			`-${L.AUTOSAVE_WINDOW_MINUTES} minutes`,
		)

// The client's part of a stored write_id
const tokenOf = (row: DocumentRow) => row.write_id.slice(0, TOKEN_LENGTH)

type Web = {
	autosave?: boolean
	// Of a new document
	id?: string
	write_id?: string
	after_write_id?: string
}

// Writes a new version with its revision and search row in one transaction.
// `write_id` ties the follow-up statements to this exact write, so nothing lands
// when the conditional write loses a race.
async function write(
	ctx: Context,
	current: DocumentRow | null,
	next: Content,
	collection: CollectionRow | null,
	{ autosave, id: newDocumentId, write_id, after_write_id }: Web = {},
): Promise<string> {
	const id = current?.id ?? newDocumentId ?? newId()
	const version = (current?.version ?? 0) + 1
	// Ends in a part of our own, as a token may be sent twice
	const writeId = write_id ? `${write_id}.${newId(8)}` : newId(16)
	const at = now()
	const properties = JSON.stringify(next.properties)
	const tags = JSON.stringify(next.tags)
	const size = byteLength(next.title + next.body + properties + tags)
	if (size > L.MAX_DOCUMENT_BYTES) {
		fail(
			'too_large',
			`Title, body, tags and properties take ${size} bytes together; the limit is ${L.MAX_DOCUMENT_BYTES}`,
		)
	}
	const values = [
		next.project_id,
		next.folder_id,
		next.collection_id,
		next.title,
		next.body,
		properties,
		tags,
		version,
		writeId,
		ctx.author,
		at,
		next.archived_at,
		id,
		collection?.version ?? null,
	]
	// Values were validated against this schema version
	const schemaUnchanged =
		'(?3 IS NULL OR EXISTS (SELECT 1 FROM collections WHERE id = ?3 AND version = ?14))'
	const main = current
		? `UPDATE documents SET project_id = ?1, folder_id = ?2, collection_id = ?3, title = ?4, body = ?5, properties = ?6, tags = ?7, version = ?8, write_id = ?9, updated_by = ?10, updated_at = ?11, archived_at = ?12
			WHERE id = ?13 AND version = ?8 - 1 AND ${schemaUnchanged}
				AND (?15 IS NULL OR substr(write_id, 1, ${TOKEN_LENGTH}) = ?15)`
		: `INSERT INTO documents (project_id, folder_id, collection_id, title, body, properties, tags, version, write_id, updated_by, updated_at, archived_at, id, created_by, created_at)
			SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?10, ?11
			WHERE ${schemaUnchanged}`
	const mine = 'FROM documents WHERE id = ? AND write_id = ?'

	const results = await ctx.db
		.batch([
			ctx.db
				.prepare(main)
				.bind(...values, ...(current ? [after_write_id ?? null] : [])),
			ctx.db
				.prepare(
					`INSERT INTO revisions (document_id, version, title, body, properties, tags, author, source, created_at)
					SELECT id, version, title, body, properties, tags, updated_by, ?, updated_at ${mine}`,
				)
				.bind(ctx.source, id, writeId),
			ctx.db
				.prepare(
					`DELETE FROM documents_fts WHERE rowid IN (SELECT seq ${mine})`,
				)
				.bind(id, writeId),
			ctx.db
				.prepare(
					`INSERT INTO documents_fts (rowid, title, body, tags, props) SELECT seq, title, body, ?, ? ${mine}`,
				)
				.bind(
					next.tags.join(' '),
					collection ? searchText(fieldsOf(collection), next.properties) : '',
					id,
					writeId,
				),
			...(autosave && current
				? [thinRevision(ctx, id, current.version, writeId)]
				: []),
		])
		.catch((error: unknown) => {
			if (isForeignKeyViolation(error)) {
				fail('conflict', 'The target folder or collection no longer exists')
			}
			throw error
		})

	if (!results[0]?.meta.changes) {
		if (current) {
			const latest = (await findDocument(ctx, id)).version
			if (latest !== current.version) conflict(latest)
		}
		fail('conflict', 'The collection changed meanwhile; read it and retry', {
			current_version: current?.version,
		})
	}
	return id
}

export const createDocument = (ctx: Context, input: unknown) =>
	create(ctx, s.parse(s.createDocument, input))

// The document an earlier send of this create made, as it is now
async function madeBefore(ctx: Context, id: string) {
	const row = await ctx.db
		.prepare('SELECT created_by FROM documents WHERE id = ?')
		.bind(id)
		.first<{ created_by: string }>()
	if (!row) return
	if (row.created_by !== ctx.author) {
		fail('invalid_input', 'id: cannot be used')
	}
	return getDocument(ctx, { id })
}

export async function createWebDocument(ctx: Context, input: unknown) {
	const data = s.parse(s.createWebDocument, input)
	const found = async () => {
		const document = data.id ? await madeBefore(ctx, data.id) : undefined
		return document && { created: false, document }
	}
	const earlier = await found()
	if (earlier) return earlier
	try {
		return { created: true, document: await create(ctx, data) }
	} catch (error) {
		// The same create, sent twice at once
		const other = isUniqueViolation(error) ? await found() : undefined
		if (other) return other
		throw error
	}
}

async function create(
	ctx: Context,
	data: z.output<typeof s.createWebDocument>,
) {
	const project = await getProject(ctx, data.project)
	if (data.collection && data.folder) {
		fail('invalid_input', 'Pass either folder or collection')
	}
	const collection = data.collection
		? await findCollection(ctx, project, data.collection)
		: null
	const body = data.body ?? ''
	checkBody(body)
	const id = await write(
		ctx,
		null,
		{
			project_id: project.id,
			folder_id: collection
				? null
				: folderIdFor(await loadFolders(ctx, project), data.folder),
			collection_id: collection?.id ?? null,
			title: data.title,
			body,
			properties: await mergeProperties(
				ctx,
				project.id,
				collection,
				{},
				data.properties,
			),
			tags: cleanTags(data.tags ?? []),
			archived_at: null,
		},
		collection,
		{ id: data.id, write_id: data.write_id },
	)
	return getDocument(ctx, { id })
}

function applyEdits(body: string, edits: { old: string; new: string }[]) {
	return edits.reduce((text, edit, index) => {
		const at = text.indexOf(edit.old)
		if (at < 0) fail('edit_no_match', `Edit ${index + 1}: old text not found`)
		if (text.indexOf(edit.old, at + 1) >= 0) {
			fail(
				'edit_not_unique',
				`Edit ${index + 1}: old text matches more than once; include more context`,
			)
		}
		return text.slice(0, at) + edit.new + text.slice(at + edit.old.length)
	}, body)
}

export const updateDocument = (ctx: Context, input: unknown) =>
	applyUpdate(ctx, s.parse(s.updateDocument, input))

export const saveDocument = (ctx: Context, input: unknown) =>
	applyUpdate(ctx, s.parse(s.saveDocument, input))

async function applyUpdate(
	ctx: Context,
	data: z.output<typeof s.saveDocument>,
) {
	const current = await findDocument(ctx, data.id)
	const overtaken =
		data.after_write_id && tokenOf(current) !== data.after_write_id
	if (current.version !== data.base_version || overtaken) {
		conflict(current.version)
	}
	if (data.body !== undefined && data.edits) {
		fail('invalid_input', 'Pass either body or edits')
	}
	const collection = await collectionById(ctx, current.collection_id)
	const before = contentOf(current)
	const body = data.edits
		? applyEdits(before.body, data.edits)
		: (data.body ?? before.body)
	checkBody(body)
	await write(
		ctx,
		current,
		{
			...before,
			title: data.title ?? before.title,
			body,
			tags: data.tags ? cleanTags(data.tags) : before.tags,
			properties: await mergeProperties(
				ctx,
				current.project_id,
				collection,
				before.properties,
				data.properties,
			),
		},
		collection,
		data,
	)
	return getDocument(ctx, { id: data.id })
}

export async function moveDocument(ctx: Context, input: unknown) {
	const data = s.parse(s.moveDocument, input)
	const current = await findDocument(ctx, data.id)
	if (data.base_version && data.base_version !== current.version) {
		conflict(current.version)
	}
	if ((data.folder === undefined) === !data.collection) {
		fail(
			'invalid_input',
			'Pass either a folder ("" for the root) or a collection',
		)
	}
	const project = await getProject(ctx, data.project ?? current.project_id)
	const collection = data.collection
		? await findCollection(ctx, project, data.collection)
		: null
	await write(
		ctx,
		current,
		{
			...contentOf(current),
			project_id: project.id,
			folder_id: collection
				? null
				: folderIdFor(await loadFolders(ctx, project), data.folder),
			collection_id: collection?.id ?? null,
		},
		collection,
	)
	return getDocument(ctx, { id: data.id })
}

async function setArchived(ctx: Context, input: unknown, archived: boolean) {
	const data = s.parse(s.documentOnly, input)
	const current = await findDocument(ctx, data.id)
	if (!!current.archived_at !== archived) {
		await write(
			ctx,
			current,
			{ ...contentOf(current), archived_at: archived ? now() : null },
			await collectionById(ctx, current.collection_id),
		)
	}
	return getDocument(ctx, { id: data.id })
}

export const archiveDocument = (ctx: Context, input: unknown) =>
	setArchived(ctx, input, true)

export const restoreDocument = (ctx: Context, input: unknown) =>
	setArchived(ctx, input, false)

export async function getDocument(ctx: Context, input: unknown) {
	const { id } = s.parse(s.documentOnly, input)
	const row = await findDocument(ctx, id)
	const project = await getProject(ctx, row.project_id)
	const tree = await loadFolders(ctx, project)
	const collection = await collectionById(ctx, row.collection_id)
	const fields = collection ? fieldsOf(collection) : []
	const properties = readableProperties(fields, JSON.parse(row.properties))

	const related = await relatedTitles(ctx, fields, [properties])

	return {
		id: row.id,
		title: row.title,
		version: row.version,
		project: project.slug,
		folder: tree.path(collection?.folder_id ?? row.folder_id) || null,
		folderId: row.folder_id,
		collection: collection
			? { id: collection.id, name: collection.name, fields }
			: null,
		location: [
			project.slug,
			collection ? collectionPath(tree, collection) : tree.path(row.folder_id),
		]
			.filter(Boolean)
			.join('/'),
		tags: JSON.parse(row.tags) as string[],
		...(collection && { properties }),
		...(related && { related }),
		created_by: row.created_by,
		updated_by: row.updated_by,
		created_at: row.created_at,
		updated_at: row.updated_at,
		archived_at: row.archived_at,
		body: row.body,
	}
}

type ListRow = {
	id: string
	title: string
	version: number
	folder_id: string | null
	tags: string
	updated_at: string
	updated_by: string
	archived_at: string | null
	collection: string | null
	collection_folder: string | null
}

export async function listDocuments(ctx: Context, input: unknown) {
	const data = s.parse(s.listDocuments, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const where = [
		'd.project_id = ?',
		`d.archived_at IS ${data.archived ? 'NOT NULL' : 'NULL'}`,
	]
	const binds: unknown[] = [project.id]
	if (data.collection) {
		const found = await findCollection(ctx, project, data.collection, tree)
		where.push('d.collection_id = ?')
		binds.push(found.id)
	} else if (data.folder !== undefined) {
		where.push('d.folder_id IS ? AND d.collection_id IS NULL')
		binds.push(folderIdFor(tree, data.folder))
	}
	if (data.cursor) {
		const [updated, id] = decodeCursor(data.cursor)
		where.push('(d.updated_at, d.id) < (?, ?)')
		binds.push(String(updated), String(id))
	}
	const limit = data.limit ?? L.LIST_DEFAULT
	const { results } = await ctx.db
		.prepare(
			`SELECT d.id, d.title, d.version, d.folder_id, d.tags, d.updated_at, d.updated_by, d.archived_at, c.name AS collection, c.folder_id AS collection_folder
			FROM documents d LEFT JOIN collections c ON c.id = d.collection_id
			WHERE ${where.join(' AND ')} ORDER BY d.updated_at DESC, d.id DESC LIMIT ?`,
		)
		.bind(...binds, limit + 1)
		.all<ListRow>()
	const page = results.slice(0, limit)
	const last = page.at(-1)
	const truncated = results.length > limit
	return {
		documents: page.map(({ folder_id, collection_folder, tags, ...row }) => ({
			...row,
			folder: tree.path(folder_id ?? collection_folder) || null,
			tags: JSON.parse(tags) as string[],
		})),
		truncated,
		...(truncated &&
			last && { next_cursor: encodeCursor([last.updated_at, last.id]) }),
	}
}

export async function listRevisions(ctx: Context, input: unknown) {
	const { id, limit = L.REVISIONS_MAX } = s.parse(s.listRevisions, input)
	await findDocument(ctx, id)
	const { results } = await ctx.db
		.prepare(
			'SELECT version, title, author, source, created_at FROM revisions WHERE document_id = ? ORDER BY version DESC LIMIT ?',
		)
		.bind(id, limit + 1)
		.all<{
			version: number
			title: string
			author: string
			source: string
			created_at: string
		}>()
	return {
		revisions: results.slice(0, limit),
		truncated: results.length > limit,
	}
}

type BacklinkRow = {
	id: string
	title: string
	project: string
	project_id: string
	folder_id: string | null
	collection: string | null
	fields: string | null
	in_body: number
	properties: string | null
}

export async function backlinks(ctx: Context, input: unknown) {
	const { id } = s.parse(s.documentOnly, input)
	await findDocument(ctx, id)
	// instr only narrows: a property counts when it is a relation holding the id
	const { results } = await ctx.db
		.prepare(
			`SELECT d.id, d.title, p.slug AS project, d.project_id,
				COALESCE(d.folder_id, c.folder_id) AS folder_id, c.name AS collection,
				instr(d.body, '/d/' || ?1) > 0 AS in_body,
				CASE WHEN instr(d.body, '/d/' || ?1) = 0 THEN c.fields END AS fields,
				CASE WHEN instr(d.body, '/d/' || ?1) = 0 THEN d.properties END AS properties
			FROM documents d
			JOIN projects p ON p.id = d.project_id
			LEFT JOIN collections c ON c.id = d.collection_id
			WHERE d.archived_at IS NULL AND d.id <> ?1
				AND (instr(d.body, '/d/' || ?1) > 0 OR instr(d.properties, ?1) > 0)
			ORDER BY d.updated_at DESC, d.id DESC`,
		)
		.bind(id)
		.all<BacklinkRow>()
	const linking = results.filter((row) => {
		if (row.in_body) return true
		if (!row.fields || !row.properties) return false
		const values = JSON.parse(row.properties) as Record<string, unknown>
		return fieldsOf({ fields: row.fields }).some((field) => {
			const value = own(values, field.id)
			return (
				field.type === 'relation' && Array.isArray(value) && value.includes(id)
			)
		})
	})
	const page = linking.slice(0, L.BACKLINKS_MAX)
	const path = await folderPaths(
		ctx,
		page.map((row) => row.project_id),
	)
	return {
		documents: page.map((row) => ({
			id: row.id,
			title: row.title,
			project: row.project,
			folder: path(row.folder_id),
			collection: row.collection,
		})),
		truncated: linking.length > page.length,
	}
}

type RevisionRow = {
	version: number
	title: string
	body: string
	properties: string
	tags: string
	author: string
	source: string
	created_at: string
}

async function findRevision(ctx: Context, id: string, version: number) {
	const row = await ctx.db
		.prepare('SELECT * FROM revisions WHERE document_id = ? AND version = ?')
		.bind(id, version)
		.first<RevisionRow>()
	return row ?? fail('not_found', `No revision ${version} of "${id}"`)
}

export async function getRevision(ctx: Context, input: unknown) {
	const { id, version } = s.parse(s.revision, input)
	const row = await findRevision(ctx, id, version)
	const current = await findDocument(ctx, id)
	const collection = await collectionById(ctx, current.collection_id)
	return {
		version: row.version,
		title: row.title,
		tags: JSON.parse(row.tags) as string[],
		properties: readableProperties(
			collection ? fieldsOf(collection) : [],
			JSON.parse(row.properties),
		),
		author: row.author,
		source: row.source,
		created_at: row.created_at,
		body: row.body,
	}
}

// Only fields of the current collection are restored. A revision with none of
// them predates the move here, so it says nothing about their values.
function restoreProperties(
	fields: Field[],
	current: Record<string, unknown>,
	old: Record<string, unknown>,
): Record<string, unknown> {
	if (!fields.some((field) => Object.hasOwn(old, field.id))) return current
	const next = { ...current }
	for (const field of fields) next[field.id] = old[field.id]
	return next
}

export async function restoreRevision(ctx: Context, input: unknown) {
	const data = s.parse(s.restoreRevision, input)
	const current = await findDocument(ctx, data.id)
	if (current.version !== data.base_version) conflict(current.version)
	const old = await findRevision(ctx, data.id, data.version)
	const collection = await collectionById(ctx, current.collection_id)
	const before = contentOf(current)
	await write(
		ctx,
		current,
		{
			...before,
			title: old.title,
			body: old.body,
			properties: restoreProperties(
				collection ? fieldsOf(collection) : [],
				before.properties,
				JSON.parse(old.properties),
			),
			tags: JSON.parse(old.tags),
		},
		collection,
	)
	return getDocument(ctx, { id: data.id })
}
