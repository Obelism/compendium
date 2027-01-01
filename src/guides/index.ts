import collections from './collections.md'
import filing from './filing.md'
import projectSetup from './project-setup.md'
import start from './start.md'
import writing from './writing.md'

export const TOPICS = [
	'start',
	'filing',
	'writing',
	'collections',
	'project-setup',
] as const

export type Topic = (typeof TOPICS)[number]

const guides: Record<Topic, { description: string; body: string }> = {
	start: {
		description: 'Read first: what to do at the start and end of a task.',
		body: start,
	},
	filing: {
		description: 'Read before creating a document, folder or tag.',
		body: filing,
	},
	writing: {
		description: 'Read before writing or changing a document.',
		body: writing,
	},
	collections: {
		description:
			'Read before querying rows, adding one or recording a decision.',
		body: collections,
	},
	'project-setup': {
		description: 'Read when connecting a repository or importing its docs.',
		body: projectSetup,
	},
}

export const GUIDES = TOPICS.map((topic) => {
	const { description, body } = guides[topic]
	const title = /^# (.+)$/m.exec(body)?.[1] ?? topic
	return { topic, title, description, body }
})

export function getGuide(topic?: Topic): string {
	const guide = GUIDES.find((g) => g.topic === (topic ?? 'start'))
	const body = guide?.body ?? ''
	if (topic) return body
	const others = GUIDES.filter((g) => g.topic !== 'start')
		.map((g) => `- \`${g.topic}\`: ${g.description}`)
		.join('\n')
	return `${body}\n## Other guides\n\nCall \`get_guide\` with one of these topics:\n\n${others}\n`
}
