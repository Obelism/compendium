import { byteLength, type Context } from './context'
import * as L from './limits'
import * as s from './schemas'
import { TOKEN_LENGTH } from './shared'
import type {
	Logo,
	SyncCollection,
	SyncDocument,
	SyncDocuments,
	SyncFolder,
	SyncProject,
	SyncSnapshot,
} from './sync-types'

// Every write_id ends in at least 8 random characters
const STAMP = 'substr(write_id, -8)'

async function sha256(text: string) {
	const hash = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(text),
	)
	return [...new Uint8Array(hash)]
		.map((byte) => byte.toString(16).padStart(2, '0'))
		.join('')
}

export async function syncSnapshot(
	ctx: Context,
	input: unknown,
): Promise<SyncSnapshot> {
	const { known } = s.parse(s.syncSnapshot, input)
	// A batch is one transaction. Fixed order keeps the digest stable
	const results = await ctx.db.batch([
		ctx.db.prepare(
			'SELECT id, slug, name, description, status, parent_id, created_at, updated_at FROM projects ORDER BY id',
		),
		ctx.db.prepare(
			'SELECT id, project_id, parent_id, name, description, position, created_at, updated_at FROM folders ORDER BY id',
		),
		ctx.db.prepare(
			'SELECT id, project_id, folder_id, name, description, fields, version, created_at, updated_at FROM collections ORDER BY id',
		),
		ctx.db.prepare(
			`SELECT id, version, ${STAMP} AS stamp FROM documents ORDER BY seq`,
		),
		ctx.db.prepare("SELECT value FROM settings WHERE key = 'logo'"),
	])
	const [projects, folders, collections, documents, settings] = results.map(
		(result) => result.results,
	) as [
		SyncProject[],
		SyncFolder[],
		(Omit<SyncCollection, 'fields'> & { fields: string })[],
		{ id: string; version: number; stamp: string }[],
		{ value: string }[],
	]
	const content = {
		projects,
		folders,
		collections: collections.map((row) => ({
			...row,
			fields: JSON.parse(row.fields) as SyncCollection['fields'],
		})),
		documents: documents.map((row): [string, number, string] => [
			row.id,
			row.version,
			row.stamp,
		]),
		logo: settings[0] ? (JSON.parse(settings[0].value) as Logo) : null,
	}
	const digest = await sha256(JSON.stringify(content))
	return digest === known ? { unchanged: true, digest } : { digest, ...content }
}

type Row = Omit<SyncDocument, 'properties' | 'tags'> & {
	wanted: string
	properties: string
	tags: string
}

const STORED_BYTES = ['title', 'body', 'properties', 'tags']
	.map((column) => `length(CAST(d.${column} AS BLOB))`)
	.join(' + ')

export async function syncDocuments(
	ctx: Context,
	input: unknown,
): Promise<SyncDocuments> {
	const { ids } = s.parse(s.syncDocuments, input)
	// Rows beyond the limit come back empty, so their bodies never reach the Worker
	const { results } = await ctx.db
		.prepare(
			`WITH found AS (
				SELECT w.key AS position, d.seq, d.id AS wanted,
					SUM(${STORED_BYTES}) OVER (ORDER BY w.key) AS total,
					row_number() OVER (ORDER BY w.key) AS n
				FROM json_each(?1) w JOIN documents d ON d.id = w.value
			)
			SELECT f.wanted, d.id, d.project_id, d.folder_id, d.collection_id, d.title, d.body, d.properties, d.tags,
				d.version, d.created_by, d.updated_by, d.created_at, d.updated_at, d.archived_at, r.source,
				${STAMP} AS stamp,
				-- A dot follows a token the client sent; the rest is the server's own
				CASE WHEN d.updated_by = ?3 AND instr(d.write_id, '.') THEN substr(d.write_id, 1, ${TOKEN_LENGTH}) END AS write_id
			FROM found f
			LEFT JOIN documents d ON d.seq = f.seq AND (f.n = 1 OR f.total <= ?2)
			LEFT JOIN revisions r ON r.document_id = d.id AND r.version = d.version
			ORDER BY f.position`,
		)
		.bind(JSON.stringify([...new Set(ids)]), L.SYNC_BATCH_BYTES, ctx.author)
		.all<Row>()

	const documents: SyncDocument[] = []
	const pending: string[] = []
	let room = L.SYNC_BATCH_BYTES
	for (const { wanted, properties, tags, ...row } of results) {
		if (row.id !== null && !pending.length) {
			const document = {
				...row,
				properties: JSON.parse(properties) as Record<string, unknown>,
				tags: JSON.parse(tags) as string[],
			}
			// JSON escaping makes it larger than stored
			room -= byteLength(JSON.stringify(document))
			if (room >= 0 || !documents.length) {
				documents.push(document)
				continue
			}
		}
		pending.push(wanted)
	}
	return { documents, pending }
}
