// Shared with the web client: no imports
export const FIELD_TYPES = [
	'text',
	'number',
	'checkbox',
	'date',
	'url',
	'select',
	'multi_select',
	'relation',
] as const

export type FieldType = (typeof FIELD_TYPES)[number]

export type Field = {
	id: string
	name: string
	type: FieldType
	options?: string[]
	targetCollectionId?: string
}

export type Value = string | number | boolean | string[]
