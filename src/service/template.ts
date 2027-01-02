import type { Field } from './fields'

export const TEMPLATE_FOLDERS = [
	{
		name: 'Strategy',
		description:
			'Goals, positioning, scope, roadmap and business decisions: why and what we build.',
	},
	{
		name: 'Research',
		description:
			'User, market and competitor research, interviews, findings and benchmarks.',
	},
	{
		name: 'Design',
		description:
			'UX, visual design, brand and components: how it looks and behaves.',
	},
	{
		name: 'Architecture',
		description:
			'System design, data, integrations and technical decisions: how it is built.',
	},
	{
		name: 'Operations',
		description:
			'Deploys, runbooks, environments and access. Never passwords, keys or other secrets.',
	},
]

const AREAS = ['Strategy', 'Design', 'Architecture', 'Operations']

type TemplateCollection = {
	name: string
	description: string
	fields: Omit<Field, 'id'>[]
}

export const TEMPLATE_COLLECTIONS: TemplateCollection[] = [
	{
		name: 'Decisions',
		description: 'One row per decision: context and reasoning in the body.',
		fields: [
			{
				name: 'Status',
				type: 'select',
				options: ['Proposed', 'Accepted', 'Rejected', 'Superseded'],
			},
			{ name: 'Area', type: 'select', options: AREAS },
			{ name: 'Date', type: 'date' },
			{ name: 'Related', type: 'relation' },
		],
	},
	{
		name: 'Resources',
		description: 'Links to documents, repositories, design files and tools.',
		fields: [
			{
				name: 'Type',
				type: 'select',
				options: [
					'Link',
					'Document',
					'Repository',
					'Design file',
					'Tool',
					'Other',
				],
			},
			{ name: 'URL', type: 'url' },
			{ name: 'Area', type: 'select', options: ['Research', ...AREAS] },
		],
	},
]

export type Template = {
	folders: { name: string; description: string }[]
	collections: string[]
}

export const DEFAULT_TEMPLATE: Template = {
	folders: TEMPLATE_FOLDERS,
	collections: TEMPLATE_COLLECTIONS.map((c) => c.name),
}

// With other folder names than the defaults, Area offers those
export function templateCollections({
	folders,
	collections,
}: Template): TemplateCollection[] {
	const names = folders.map((f) => f.name)
	const customised =
		JSON.stringify(names) !==
		JSON.stringify(TEMPLATE_FOLDERS.map((f) => f.name))
	return TEMPLATE_COLLECTIONS.filter((c) => collections.includes(c.name)).map(
		(collection) =>
			customised
				? {
						...collection,
						fields: collection.fields.flatMap((field) => {
							if (field.name !== 'Area') return [field]
							return names.length ? [{ ...field, options: names }] : []
						}),
					}
				: collection,
	)
}
