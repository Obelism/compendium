import { collectionOutput, fieldsOf, findCollection } from './collections'
import { byteLength, type Context } from './context'
import { decodeCursor, encodeCursor } from './cursor'
import { loadFolders } from './folders'
import * as L from './limits'
import {
	compare,
	pageLimit,
	rowOutput,
	selectRows,
	type Key,
	type QueryRow,
} from './query-core'
import { getProject } from './projects'
import { relatedTitles } from './relations'
import * as s from './schemas'

export async function queryCollection(ctx: Context, input: unknown) {
	const data = s.parse(s.queryCollection, input)
	const project = await getProject(ctx, data.project)
	const tree = await loadFolders(ctx, project)
	const collection = await findCollection(ctx, project, data.collection, tree)
	const fields = fieldsOf(collection)

	const { results } = await ctx.db
		.prepare(
			`SELECT id, title, version, properties, tags, created_at, updated_at, updated_by
			FROM documents WHERE collection_id = ? AND archived_at IS NULL`,
		)
		.bind(collection.id)
		.all<
			Omit<QueryRow, 'properties' | 'tags'> &
				Record<'properties' | 'tags', string>
		>()

	const { matches, direction } = selectRows(
		fields,
		results.map((row) => ({
			...row,
			properties: JSON.parse(row.properties),
			tags: JSON.parse(row.tags),
		})),
		data.filters,
		data.sort,
	)

	const after = data.cursor
		? (decodeCursor(data.cursor) as [Key, string])
		: null
	const rest = after
		? matches.filter(
				({ key, row }) => compare([key, row.id], after, direction) > 0,
			)
		: matches

	const max = data.include_body ? L.QUERY_BODY_MAX : L.LIST_MAX
	const limit = pageLimit(data.limit, max)
	const page = rest.slice(0, limit)

	let room = L.QUERY_BODY_BYTES
	const bodies = new Map<string, string>()
	if (data.include_body && page.length) {
		const found = await ctx.db
			.prepare(
				'SELECT id, body FROM documents WHERE id IN (SELECT value FROM json_each(?))',
			)
			.bind(JSON.stringify(page.map((m) => m.row.id)))
			.all<{ id: string; body: string }>()
		const all = new Map(found.results.map((r) => [r.id, r.body]))
		for (const { row } of page) {
			const body = all.get(row.id) ?? ''
			const size = byteLength(body)
			if (size > room) continue
			room -= size
			bodies.set(row.id, body)
		}
	}

	const bodyOf = (id: string): { body?: string; body_cut?: true } => {
		if (!data.include_body) return {}
		const body = bodies.get(id)
		return body === undefined ? { body_cut: true } : { body }
	}

	const last = page.at(-1)
	const truncated = rest.length > limit
	const rows = page.map(({ row }) => rowOutput(fields, row))
	const related = await relatedTitles(
		ctx,
		fields,
		rows.map((row) => row.properties),
	)
	return {
		collection: collectionOutput(tree, collection),
		...(related && { related }),
		rows: rows.map((row) => ({ ...row, ...bodyOf(row.id) })),
		total: matches.length,
		truncated,
		...(truncated &&
			last && { next_cursor: encodeCursor([last.key, last.row.id]) }),
	}
}
