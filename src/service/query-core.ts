// Shared with the web client: nothing that needs D1 or Worker types
import { fail } from './errors'
import {
	findField,
	findOption,
	readableProperties,
	visibleValue,
	type Field,
	type Value,
} from './fields'
import * as L from './limits'
import { nameKey, own } from './shared'

export type QueryRow = {
	id: string
	title: string
	version: number
	properties: Record<string, unknown>
	tags: string[]
	created_at: string
	updated_at: string
	updated_by: string
}

type Column = {
	type: 'string' | 'number' | 'date' | 'list' | 'other'
	field?: Field
	read: (row: QueryRow) => Value | undefined
}

function column(fields: Field[], ref: string): Column {
	switch (ref.toLowerCase()) {
		case 'title':
			return { type: 'string', read: (row) => row.title }
		case 'tags':
			return {
				type: 'list',
				read: (row) => (row.tags.length ? row.tags : undefined),
			}
		case 'created_at':
			return { type: 'date', read: (row) => row.created_at }
		case 'updated_at':
			return { type: 'date', read: (row) => row.updated_at }
	}
	const field = findField(fields, ref)
	const types = {
		text: 'string',
		url: 'string',
		number: 'number',
		date: 'date',
		multi_select: 'list',
		relation: 'list',
		select: 'other',
		checkbox: 'other',
	} as const
	return {
		type: types[field.type],
		field,
		read: (row) => visibleValue(field, row.properties[field.id]),
	}
}

export type Filter = { field: string; op: string; value?: unknown }

const same = (a: unknown, b: unknown) =>
	typeof a === 'string' && typeof b === 'string'
		? nameKey(a) === nameKey(b)
		: a === b

function predicate(
	fields: Field[],
	{ field: ref, op, value }: Filter,
): (row: QueryRow) => boolean {
	const { type, field, read } = column(fields, ref)

	if (op === 'is_empty') {
		const want = value !== false
		return (row) => (read(row) === undefined) === want
	}
	if (value === undefined || value === null) {
		fail('invalid_input', `Filter "${op}" on "${ref}" needs a value`)
	}
	if ((op === 'in') !== Array.isArray(value)) {
		fail(
			'invalid_input',
			`Filter "${op}" on "${ref}" takes ${op === 'in' ? 'a list' : 'a single value'}`,
		)
	}
	const wanted = [value].flat()
	if (field?.options && op !== 'contains') {
		for (const item of wanted) findOption(field, item)
	}
	const any = (row: QueryRow, test: (item: unknown) => boolean) =>
		[read(row) ?? []].flat().some(test)

	if (op === 'eq' || op === 'in') {
		return (row) => any(row, (item) => wanted.some((w) => same(item, w)))
	}
	if (op === 'neq') return (row) => !any(row, (item) => same(item, value))
	if (op === 'contains') {
		const needle = nameKey(String(value))
		return (row) =>
			any(row, (item) =>
				type === 'list'
					? same(item, value)
					: nameKey(String(item)).includes(needle),
			)
	}

	if (type !== 'date' && type !== 'number') {
		fail(
			'invalid_input',
			`"${op}" works on date, number, created_at and updated_at`,
		)
	}
	if (typeof value !== (type === 'number' ? 'number' : 'string')) {
		fail('invalid_input', `Wrong value type for "${op}" on "${ref}"`)
	}
	const bound = value as string | number
	return (row) => {
		const actual = read(row) as string | number | undefined
		if (actual === undefined) return false
		return op === 'before' ? actual < bound : actual > bound
	}
}

export type Key = string | number | null

const sortKey = (value: Value | undefined): Key => {
	if (value === undefined) return null
	if (typeof value === 'number') return value
	if (typeof value === 'boolean') return Number(value)
	// Bounded, so the cursor stays small; rows equal up to here order by id
	return nameKey([value].flat().join(', '))
		.slice(0, L.SORT_KEY_MAX)
		.toWellFormed()
}

// Empty values sort last in both directions; ids break ties
export function compare(a: [Key, string], b: [Key, string], direction: number) {
	const [x, y] = [a[0], b[0]]
	if (x !== y) {
		if (x === null) return 1
		if (y === null) return -1
		return (x < y ? -1 : 1) * direction
	}
	return a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0
}

// The rows that pass, in order, each with the key it was placed by
export function selectRows(
	fields: Field[],
	rows: QueryRow[],
	filters: Filter[] = [],
	by: { field: string; direction?: 'asc' | 'desc' } = { field: 'created_at' },
) {
	const tests = filters.map((filter) => predicate(fields, filter))
	// An unknown field is refused also when there are no rows
	const sort = column(fields, by.field)
	const direction = by.direction === 'desc' ? -1 : 1
	const matches = rows
		.map((row) => ({ row, key: sortKey(sort.read(row)) }))
		.filter(({ row }) => tests.every((test) => test(row)))
		.sort((a, b) => compare([a.key, a.row.id], [b.key, b.row.id], direction))
	return { matches, direction }
}

export const pageLimit = (limit: number | undefined, max: number) =>
	Math.min(limit ?? L.LIST_DEFAULT, max)

export const rowOutput = (fields: Field[], row: QueryRow) => ({
	id: row.id,
	title: row.title,
	version: row.version,
	properties: readableProperties(fields, row.properties),
	tags: row.tags,
	updated_at: row.updated_at,
	updated_by: row.updated_by,
})

// Every id that the rows' relations point at
export function relatedIds(
	fields: Field[],
	rows: Record<string, Value>[],
): string[] {
	const names = fields.filter((f) => f.type === 'relation').map((f) => f.name)
	const ids = rows.flatMap((row) =>
		names.flatMap((name) => (own(row, name) as string[] | undefined) ?? []),
	)
	return [...new Set(ids)]
}

// The folder's ancestors and itself, outermost first
export function folderChainOf<T extends { parent_id: string | null }>(
	byId: ReadonlyMap<string, T>,
	id: string | null,
) {
	const chain: T[] = []
	let current = id ? byId.get(id) : undefined
	while (current && chain.length <= L.MAX_DEPTH) {
		chain.unshift(current)
		current = current.parent_id ? byId.get(current.parent_id) : undefined
	}
	return chain
}
