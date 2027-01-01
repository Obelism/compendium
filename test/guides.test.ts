import { describe, expect, it } from 'vitest'
import type { z } from 'zod'
import { GUIDES, TOPICS, type Topic } from '../src/guides'
import { FIELD_TYPES } from '../src/service/field-types'
import * as s from '../src/service/schemas'
import { TEMPLATE_COLLECTIONS, TEMPLATE_FOLDERS } from '../src/service/template'
import { ok, rpc, tool } from './mcp-client'

const body = (topic: Topic) => GUIDES.find((g) => g.topic === topic)?.body ?? ''

// Which tool each JSON example belongs to, in the order they appear
const EXAMPLES: Record<Topic, [string, z.ZodType][]> = {
	start: [['query_collection', s.queryCollection]],
	filing: [],
	writing: [['update_document', s.updateDocument]],
	collections: [
		['query_collection', s.queryCollection],
		['create_document', s.createDocument],
	],
	'project-setup': [],
}

const examples = (topic: Topic) =>
	[...body(topic).matchAll(/^```json\n([\s\S]*?)^```/gm)].map(
		(match) => JSON.parse(match[1] ?? '') as Record<string, unknown>,
	)

// The first column of the table under a header starting with `header`
function column(topic: Topic, header: string): string[] {
	const lines = body(topic).split('\n')
	const start = lines.findIndex((line) =>
		line.replace(/\s+/g, ' ').startsWith(`| ${header} |`),
	)
	expect(start, header).toBeGreaterThanOrEqual(0)
	const cells: string[] = []
	for (const line of lines.slice(start + 2)) {
		if (!line.startsWith('|')) break
		cells.push(line.split('|')[1]?.trim() ?? '')
	}
	return cells
}

const ticked = (text: string) =>
	[...text.matchAll(/`([^`\n]+)`/g)].map((match) => match[1] ?? '')

describe('guides', () => {
	it('have a title from their heading and a one-line description', () => {
		expect(GUIDES.map((g) => g.topic)).toEqual([...TOPICS])
		for (const guide of GUIDES) {
			expect(guide.body.startsWith(`# ${guide.title}\n`), guide.topic).toBe(
				true,
			)
			expect(guide.description).not.toContain('\n')
		}
	})

	it('name only tools that exist', async () => {
		const { tools } = (await rpc('tools/list')) as {
			tools: { name: string }[]
		}
		const names = new Set(tools.map((t) => t.name))
		const mentioned = GUIDES.flatMap((g) => ticked(g.body)).filter((token) =>
			/^(search|(get|list|create|update|delete|query|move|archive|restore)_[a-z_]+)$/.test(
				token,
			),
		)
		expect(mentioned.length).toBeGreaterThan(10)
		expect(mentioned.filter((name) => !names.has(name))).toEqual([])
	})

	it('have JSON examples that match the tool schemas', () => {
		for (const topic of TOPICS) {
			const found = examples(topic)
			expect(found, topic).toHaveLength(EXAMPLES[topic].length)
			found.forEach((example, i) => {
				const [name, schema] = EXAMPLES[topic][i] ?? []
				// Equality also catches keys the schema would silently drop
				expect(schema?.parse(example), `${topic}: ${name}`).toEqual(example)
			})
		}
	})

	it('mention the operators, field types and folders of the code', () => {
		const operators =
			s.queryCollection.shape.filters.unwrap().element.shape.op.options
		const mentioned = column('collections', 'Operator').flatMap(ticked)
		expect(mentioned.sort()).toEqual([...operators].sort())

		for (const type of column('collections', 'Field type').flatMap(ticked)) {
			expect(FIELD_TYPES).toContain(type)
		}
		expect(column('filing', 'Folder')).toEqual(
			TEMPLATE_FOLDERS.map((f) => f.name),
		)

		const statuses = TEMPLATE_COLLECTIONS.find(
			(c) => c.name === 'Decisions',
		)?.fields.find((f) => f.name === 'Status')?.options
		for (const status of ['Proposed', 'Accepted', 'Rejected', 'Superseded']) {
			expect(body('collections')).toContain(status)
			expect(statuses).toContain(status)
		}
	})

	it('have examples that work on a templated project', async () => {
		const project = 'my-project'
		await ok('create_project', { name: 'My project' })

		for (const topic of ['start', 'collections'] as const) {
			for (const [i, example] of examples(topic).entries()) {
				const [name] = EXAMPLES[topic][i] ?? []
				await ok(name ?? '', example)
			}
		}
		const rows = await ok('query_collection', {
			project,
			collection: 'Decisions',
		})
		expect(rows.rows).toHaveLength(1)

		await ok('create_folder', { project, path: 'Architecture/Payments' })
		const [edit] = examples('writing')
		const doc = await ok('create_document', {
			project,
			folder: 'Architecture/Payments',
			title: 'Order storage',
			body: 'Totals are stored in euros.',
		})
		// The example is based on a fourth version
		for (const version of [1, 2, 3]) {
			await ok('update_document', {
				id: doc.id,
				base_version: version,
				tags: [`v${version}`],
			})
		}
		await ok('update_document', { ...edit, id: doc.id })
		expect((await ok('get_document', { id: doc.id })).body).toBe(
			'Totals are stored in cents.',
		)
	})
})

describe('guides over MCP', () => {
	it('keeps the server instructions short', async () => {
		const init = await rpc('initialize', {
			protocolVersion: '2025-06-18',
			capabilities: {},
			clientInfo: { name: 'test', version: '1' },
		})
		const instructions = init.instructions as string
		expect(instructions.length).toBeLessThanOrEqual(2000)
		expect(instructions.split('\n- ')[1]).toContain('get_guide')
	})

	it('returns a guide as plain Markdown', async () => {
		const first = await tool('get_guide')
		expect(first.isError).toBe(false)
		expect(first.text.startsWith(body('start'))).toBe(true)
		for (const guide of GUIDES.slice(1)) {
			expect(first.text).toContain(`- \`${guide.topic}\`: ${guide.description}`)
		}
		for (const topic of TOPICS) {
			expect((await tool('get_guide', { topic })).text).toBe(body(topic))
		}
		const unknown = await tool('get_guide', { topic: 'nope' })
		expect(unknown.isError).toBe(true)
		expect(unknown.text).toContain('project-setup')
	})

	it('lists and reads the guides as resources', async () => {
		const { resources } = (await rpc('resources/list')) as {
			resources: { uri: string; mimeType: string }[]
		}
		expect(resources.map((r) => [r.uri, r.mimeType])).toEqual(
			TOPICS.map((topic) => [`guide://${topic}`, 'text/markdown']),
		)
		for (const topic of TOPICS) {
			const read = await rpc('resources/read', { uri: `guide://${topic}` })
			expect(read.contents).toEqual([
				{
					uri: `guide://${topic}`,
					mimeType: 'text/markdown',
					text: body(topic),
				},
			])
		}
	})

	it('offers a prompt to connect a repository', async () => {
		const { prompts } = (await rpc('prompts/list')) as {
			prompts: { name: string; arguments: { required?: boolean }[] }[]
		}
		expect(prompts.map((p) => p.name)).toEqual(['connect-repository'])
		expect(prompts[0]?.arguments[0]?.required).toBeFalsy()

		const prompt = async (args: Record<string, string>) => {
			const got = (await rpc('prompts/get', {
				name: 'connect-repository',
				arguments: args,
			})) as { messages: { content: { text: string } }[] }
			return got.messages[0]?.content.text ?? ''
		}
		const plain = await prompt({})
		expect(plain).toContain('"project-setup"')
		expect(plain).toContain('confirmation')
		expect(plain).not.toContain('as project')
		expect(await prompt({ project: 'shop' })).toContain('as project "shop"')
	})
})
