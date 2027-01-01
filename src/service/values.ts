// Shared with the web client: nothing that needs D1 or Worker types
import type { Field, Value } from './field-types'
import { isUrl, own } from './shared'

export const isDate = (value: string) =>
	/^\d{4}-\d{2}-\d{2}$/.test(value) &&
	!Number.isNaN(Date.parse(value)) &&
	new Date(value).toISOString().startsWith(value)

// The stored value as the current schema sees it: values of a dropped option or
// an earlier type stay stored but are hidden
export function visibleValue(field: Field, stored: unknown): Value | undefined {
	switch (field.type) {
		case 'text':
			return typeof stored === 'string' ? stored : undefined
		case 'number':
			return typeof stored === 'number' ? stored : undefined
		case 'checkbox':
			return typeof stored === 'boolean' ? stored : undefined
		case 'date':
			return typeof stored === 'string' && isDate(stored) ? stored : undefined
		case 'url':
			return typeof stored === 'string' && isUrl(stored) ? stored : undefined
		case 'select':
			return typeof stored === 'string' && field.options?.includes(stored)
				? stored
				: undefined
		case 'multi_select':
		case 'relation': {
			if (!Array.isArray(stored)) return undefined
			const list = stored.filter(
				(item): item is string =>
					typeof item === 'string' &&
					(field.type === 'relation' || !!field.options?.includes(item)),
			)
			return list.length ? list : undefined
		}
	}
}

export function readableProperties(
	fields: Field[],
	stored: Record<string, unknown>,
): Record<string, Value> {
	const out: Record<string, Value> = {}
	for (const field of fields) {
		const value = visibleValue(field, own(stored, field.id))
		if (value !== undefined) out[field.name] = value
	}
	return out
}
