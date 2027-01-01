import type { FieldType } from '../../../src/service/field-types'

export type Filter = {
	field: string
	op: string
	value: string
	/** Shown instead of the value, where that is an id */
	text?: string
}

export type Sort = { field: string; direction: 'asc' | 'desc' }

export const DEFAULT_SORT: Sort = { field: 'created_at', direction: 'desc' }

const decapitalise = (word: string) =>
	/^[A-Z][a-z]*$/.test(word) ? word.toLowerCase() : word

export const lowerName = (name: string) =>
	name.split(' ').map(decapitalise).join(' ')

const NOT_PLURAL = new Set(['news', 'series', 'species'])
// Not "-y" in the singular
const IES = new Set(['movies', 'cookies', 'zombies', 'selfies', 'calories'])

/** "Decisions" → "decision", or null when the name is not a simple plural */
export function singular(name: string): string | null {
	if (!/^[A-Za-z]+( [A-Za-z]+)*$/.test(name)) return null
	const lower = lowerName(name)
	const last = lower.split(' ').at(-1)?.toLowerCase() ?? ''
	if (last.length < 3 || NOT_PLURAL.has(last) || !last.endsWith('s')) {
		return null
	}
	if (last === 'statuses') return lower.slice(0, -2)
	if (/(ss|us|is)$/.test(last)) return null
	if (last.length > 4 && last.endsWith('ies') && !IES.has(last))
		return `${lower.slice(0, -3)}y`
	if (/(ch|sh|x|ss)es$/.test(last)) return lower.slice(0, -2)
	return lower.slice(0, -1)
}

/** "31 Dec", with the year when it is not this one */
export function shortDate(value: string, now = new Date()) {
	const date = new Date(value)
	if (Number.isNaN(date.getTime())) return value
	// A date without a time is a calendar day, not an instant
	const timeZone = value.length === 10 ? 'UTC' : undefined
	const year = (d: Date, zone?: string) =>
		new Intl.DateTimeFormat('en-GB', {
			year: 'numeric',
			timeZone: zone,
		}).format(d)
	return new Intl.DateTimeFormat('en-GB', {
		day: 'numeric',
		month: 'short',
		...(year(date, timeZone) !== year(now) && { year: 'numeric' }),
		timeZone,
	}).format(date)
}

export const fieldLabel = (field: string) =>
	field === 'title' ? 'Title' : field === 'tags' ? 'Tags' : field

export function opsOf(field: string, type?: FieldType) {
	if (field === 'tags') return ['eq', 'neq', 'is_empty']
	switch (type) {
		case 'number':
		case 'date':
			return ['eq', 'neq', 'after', 'before', 'is_empty']
		// Both against true: "not checked" has to include empty
		case 'checkbox':
			return ['eq', 'neq']
		case 'relation':
		case 'multi_select':
			return ['eq', 'neq', 'is_empty']
		case 'select':
			return ['eq', 'neq', 'contains', 'is_empty']
		default:
			return ['contains', 'eq', 'neq', 'is_empty']
	}
}

/** A filter on the field as the dialog first offers it */
export const newFilter = (field: string, type?: FieldType): Filter => ({
	field,
	op: opsOf(field, type)[0] ?? 'eq',
	value: type === 'checkbox' ? 'true' : '',
})

export function queryFilter({ field, op, value }: Filter, type?: FieldType) {
	if (op === 'is_empty') return { field, op }
	if (op !== 'contains') {
		if (type === 'number') return { field, op, value: Number(value) }
		if (type === 'checkbox') return { field, op, value: value === 'true' }
	}
	return { field, op, value }
}

export function opLabel(op: string, type?: FieldType) {
	if (type === 'checkbox') {
		return op === 'eq' ? 'is checked' : 'is not checked'
	}
	if (op === 'eq') return 'is'
	if (op === 'neq') return 'is not'
	if (op === 'contains') return 'contains'
	if (op === 'before') return type === 'number' ? 'is below' : 'is before'
	if (op === 'after') return type === 'number' ? 'is above' : 'is after'
	return 'is empty'
}

export function conditionText(filter: Filter, type?: FieldType) {
	const name = fieldLabel(filter.field)
	if (filter.op === 'is_empty') return `${name} is empty`
	if (type === 'checkbox') return `${name} ${opLabel(filter.op, type)}`
	const value =
		filter.text ??
		(type === 'date' ? shortDate(filter.value) : filter.value.trim())
	return `${name} ${opLabel(filter.op, type)} ${value}`
}

const ORDERS: Partial<Record<FieldType, [string, string]>> = {
	number: ['low to high', 'high to low'],
	date: ['oldest first', 'newest first'],
	checkbox: ['unchecked first', 'checked first'],
}

export function sortText({ field, direction }: Sort, type?: FieldType) {
	const up = direction === 'asc'
	if (field === 'created_at') return up ? 'Oldest first' : 'Newest first'
	if (field === 'updated_at') {
		return up ? 'Least recently updated' : 'Recently updated'
	}
	const [asc, desc] = (type && ORDERS[type]) ?? ['A to Z', 'Z to A']
	return `${fieldLabel(field)}, ${up ? asc : desc}`
}

const SETTLED = new Set(['accepted', 'done', 'active', 'live'])
const OPEN = new Set(['proposed', 'draft', 'todo', 'planned', 'in progress'])

export function statusTone(value: string): 'plain' | 'warn' | 'neutral' {
	const key = value.trim().toLowerCase()
	return SETTLED.has(key) ? 'plain' : OPEN.has(key) ? 'warn' : 'neutral'
}
