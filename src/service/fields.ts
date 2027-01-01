import { fail } from './errors'
import * as L from './limits'
import { isUrl, nameKey, newId } from './shared'
import type { Field, FieldType, Value } from './field-types'
import { isDate, visibleValue } from './values'

export type { Field, FieldType, Value }
export { readableProperties, visibleValue } from './values'

type FieldInput = Omit<Field, 'id'> & { id?: string }

// Without an id a field keeps the id of the existing field with the same name
export function buildFields(input: FieldInput[], previous: Field[]): Field[] {
	const names = new Set<string>()
	const ids = new Set<string>()
	return input.map((field) => {
		const key = nameKey(field.name)
		if (names.has(key)) {
			fail('invalid_input', `Duplicate field name "${field.name}"`)
		}
		names.add(key)

		let old: Field | undefined
		if (field.id) {
			old = previous.find((p) => p.id === field.id)
			if (!old) fail('invalid_input', `Unknown field id "${field.id}"`)
		} else {
			old = previous.find(
				(p) => nameKey(p.name) === key && !input.some((f) => f.id === p.id),
			)
		}
		const id = old?.id ?? `f_${newId(8)}`
		if (ids.has(id))
			fail('invalid_input', `Field "${field.name}" repeats an id`)
		ids.add(id)

		const built: Field = { id, name: field.name, type: field.type }
		if (field.type === 'select' || field.type === 'multi_select') {
			const options = field.options ?? old?.options ?? []
			if (new Set(options.map(nameKey)).size !== options.length) {
				fail('invalid_input', `Duplicate option in field "${field.name}"`)
			}
			built.options = options
		}
		if (field.type === 'relation' && field.targetCollectionId) {
			built.targetCollectionId = field.targetCollectionId
		}
		return built
	})
}

export function findOption(field: Field, value: unknown): string {
	const options = field.options ?? []
	const match =
		typeof value === 'string'
			? options.find((o) => nameKey(o) === nameKey(value.trim()))
			: undefined
	if (match === undefined) {
		fail(
			'invalid_input',
			`Unknown option ${JSON.stringify(value)} for "${field.name}". Valid: ${options.join(', ') || '(none defined)'}`,
			{ field: field.name, validOptions: options },
		)
	}
	return match
}

// null or an empty value means "clear"
export function parseValue(field: Field, value: unknown): Value | null {
	if (value === null || value === '') return null
	const bad = (expected: string): never =>
		fail('invalid_input', `"${field.name}" takes ${expected}`)
	const list = (): string[] => {
		const items: unknown[] = Array.isArray(value) ? value : [value]
		return items.every((item) => typeof item === 'string')
			? (items as string[])
			: bad('a list of strings')
	}

	switch (field.type) {
		case 'text':
			if (typeof value !== 'string') return bad('text')
			if (value.length > L.MAX_TEXT_VALUE) {
				fail('too_large', `"${field.name}" is too long`)
			}
			return value
		case 'number':
			return typeof value === 'number' && Number.isFinite(value)
				? value
				: bad('a number')
		case 'checkbox':
			return typeof value === 'boolean' ? value : bad('true or false')
		case 'date':
			return typeof value === 'string' && isDate(value)
				? value
				: bad('a date as YYYY-MM-DD')
		case 'url':
			return typeof value === 'string' &&
				value.length <= L.MAX_TEXT_VALUE &&
				isUrl(value)
				? value
				: bad('an http, https or mailto URL')
		case 'select':
			return findOption(field, value)
		case 'multi_select': {
			const picked = list().map((item) => findOption(field, item))
			return picked.length ? [...new Set(picked)] : null
		}
		case 'relation': {
			const ids = [...new Set(list())]
			if (ids.length > L.MAX_RELATIONS) {
				fail('too_large', `"${field.name}" has too many relations`)
			}
			return ids.length ? ids : null
		}
	}
}

export function findField(fields: Field[], ref: string): Field {
	const field =
		fields.find((f) => nameKey(f.name) === nameKey(ref)) ??
		fields.find((f) => f.id === ref)
	if (!field) {
		const valid = fields.map((f) => f.name)
		fail(
			'invalid_input',
			`Unknown field "${ref}". Valid: ${valid.join(', ') || '(none)'}`,
			{ validFields: valid },
		)
	}
	return field
}

export function searchText(
	fields: Field[],
	stored: Record<string, unknown>,
): string {
	return fields
		.filter((f) => f.type !== 'checkbox' && f.type !== 'relation')
		.flatMap((f) => visibleValue(f, stored[f.id]) ?? [])
		.join(' \n')
}
