// The client's views over a synced copy answer as the server's endpoints do
import { beforeAll, describe, expect, it } from 'vitest'
import type { Copy } from '../client/src/local/types'
import * as views from '../client/src/local/views'
import * as service from '../src/service'
import type { Context } from '../src/service/context'
import type { Filter } from '../src/service/query-core'
import { SHARED_SLUG } from '../src/service/shared'
import type { SyncDocument, SyncSnapshot } from '../src/service/sync-types'
import { ctx } from './helpers'

const web: Context = { ...ctx, source: 'web' }
const SLUGS = ['main', 'child', 'sibling', 'other', 'old', SHARED_SLUG]

type Full = Extract<SyncSnapshot, { documents: unknown }>

async function copyOf(): Promise<Copy> {
	const snapshot = (await service.syncSnapshot(ctx, {})) as Full
	const documents = new Map<string, SyncDocument>()
	let wanted = snapshot.documents.map(([id]) => id)
	while (wanted.length) {
		const result = await service.syncDocuments(ctx, {
			ids: wanted.slice(0, 500),
		})
		for (const row of result.documents) documents.set(row.id, row)
		wanted = [...result.pending, ...wanted.slice(500)]
	}
	const { projects, folders, collections } = snapshot
	return { projects, folders, collections, documents }
}

let copy: Copy
let rows = ''
const collections: [string, string][] = []

// Each write a millisecond after the last, so orders by time are settled
const tick = () => new Promise((done) => setTimeout(done, 2))

beforeAll(async () => {
	const project = async (slug: string, input: object = {}) =>
		service.createProject(ctx, {
			name: slug.toUpperCase(),
			slug,
			template: false,
			...input,
		})
	await project('main', { template: true, description: 'The main one' })
	await project('child', { parent: 'main' })
	await project('sibling', { parent: 'main' })
	await project('other')
	await project('old')
	await project('old-child', { parent: 'old' })

	const create = async (slug: string, input: object, by = web) => {
		await tick()
		return service.createDocument(by, { project: slug, ...input })
	}
	const folder = (slug: string, path: string, input: object = {}) =>
		service.createFolder(ctx, { project: slug, path, ...input })
	await folder('main', 'Zulu/Inner', { description: 'deep' })
	await folder('main', 'alpha/Inner')
	await folder('main', 'Éclair')
	await service.updateFolder(ctx, {
		project: 'main',
		folder: 'alpha',
		position: 0,
	})
	await folder('child', 'Notes')

	const target = await service.createCollection(ctx, {
		project: 'child',
		name: 'Targets',
		folder: 'Notes',
		fields: [{ name: 'Kind', type: 'text' }],
	})
	const collection = await service.createCollection(ctx, {
		project: 'main',
		name: 'Rows',
		folder: 'Zulu',
		description: 'Everything',
		fields: [
			{ name: 'Text', type: 'text' },
			{ name: 'Number', type: 'number' },
			{ name: 'Checked', type: 'checkbox' },
			{ name: 'Date', type: 'date' },
			{ name: 'Url', type: 'url' },
			{ name: 'State', type: 'select', options: ['Open', 'Done', 'Gone'] },
			{ name: 'Tags2', type: 'multi_select', options: ['a', 'b', 'c'] },
			{ name: 'Links', type: 'relation', targetCollectionId: target.id },
			{ name: 'Old', type: 'text' },
		],
	})
	rows = collection.id
	collections.push(['main', rows], ['child', target.id])
	const linked = await create('child', {
		title: 'Linked',
		collection: 'Targets',
	})
	const leaving = await create('child', {
		title: 'Moved away',
		collection: 'Targets',
	})
	const gone = await create('child', {
		title: 'Archived target',
		collection: 'Targets',
	})

	const words = ['apple', 'Banana', 'cherry', 'éclair', 'Apple pie', '']
	const ids: string[] = []
	for (let i = 0; i < 215; i++) {
		const { id } = await service.createDocument(web, {
			project: 'main',
			collection: 'Rows',
			title: `${words[i % 6] || 'Row'} ${i % 40}`,
			body: `body ${i}`,
			tags: i % 3 ? [`t${i % 4}`, 'All'] : [],
			properties: {
				...(i % 2 && { Text: words[i % 6] }),
				...(i % 3 && { Number: (i % 7) - 3 }),
				...(i % 4 && { Checked: i % 8 > 3 }),
				...(i % 5 && { Date: `2026-0${(i % 9) + 1}-1${i % 10}` }),
				...(i % 6 && { Url: `https://example.com/${i % 11}` }),
				...(i % 3 && { State: ['Open', 'Done', 'Gone'][i % 3] }),
				...(i % 4 && { Tags2: i % 8 > 3 ? ['a', 'b'] : ['c'] }),
				...(!(i % 9) && { Links: [linked.id, leaving.id, gone.id] }),
				Old: 'hidden later',
			},
		})
		ids.push(id)
	}
	await service.archiveDocument(web, { id: ids[7] as string })
	await service.archiveDocument(web, { id: gone.id })
	await service.moveDocument(web, {
		id: leaving.id,
		project: 'other',
		folder: '',
	})

	// A removed option, a renamed and a removed field
	const fields = collection.fields
		.filter((f) => f.name !== 'Old')
		.map((f) => ({
			...f,
			...(f.name === 'Text' && { name: 'Words' }),
			...(f.name === 'State' && { options: ['Open', 'Done'] }),
		}))
	await service.updateCollection(ctx, {
		project: 'main',
		collection: rows,
		base_version: collection.version,
		force: true,
		fields,
	})

	await create('main', { title: 'loose', body: `[x](/d/${linked.id})` })
	await create('main', { title: 'Loose b', folder: 'Zulu/Inner' }, ctx)
	await create('main', { title: 'Same', folder: 'alpha' })
	await create('main', { title: 'Same', folder: 'alpha' })
	await create('main', { title: 'éta', folder: 'alpha' })
	await create('main', { title: 'Zeta', folder: 'alpha', tags: ['One'] })
	await create('child', { title: 'In child', folder: 'Notes' })
	await create('sibling', { title: 'In sibling' })
	await create('other', { title: 'In other' })
	await create('old', { title: 'In old' })
	await create(SHARED_SLUG, { title: 'In shared' })
	const { id } = await create('main', { title: 'Put away' })
	await service.archiveDocument(web, { id })
	await service.updateProject(ctx, { project: 'old', status: 'archived' })
	await service.updateProject(ctx, {
		project: 'sibling',
		status: 'archived',
	})
	copy = await copyOf()
}, 120_000)

describe('views', () => {
	it('lists projects', async () => {
		expect(views.listProjects(copy)).toEqual(
			(await service.listProjects(ctx)).projects,
		)
	})

	it.each([...SLUGS, 'old-child'])('shows the tree of %s', async (slug) => {
		const { truncated, ...tree } = await service.projectTree(ctx, {
			project: slug,
		})
		expect(truncated).toBe(false)
		expect(views.projectTree(copy, slug)).toEqual(tree)
	})

	it.each(SLUGS)('lists recent and archived of %s', async (slug) => {
		const overview = await service.projectOverview(ctx, { project: slug })
		expect(views.projectRecent(copy, slug)).toEqual(overview.recent)
		const archived = await service.listDocuments(ctx, {
			project: slug,
			archived: true,
			limit: 200,
		})
		expect(views.archivedDocuments(copy, slug)).toEqual({
			documents: archived.documents,
			truncated: archived.truncated,
		})
	})

	it('lists what changed', async () => {
		for (const limit of [6, 8, 30, 100]) {
			expect(views.recentDocuments(copy, limit)).toEqual(
				(await service.recentDocuments(ctx, { limit })).documents,
			)
		}
	})

	it.each(SLUGS)('offers relations of %s', async (slug) => {
		expect(views.relationTargets(copy, slug)).toEqual(
			(await service.relationTargets(ctx, { project: slug })).collections,
		)
		for (const collection of [undefined, ...collections.map(([, id]) => id)]) {
			const found = await service.relationCandidates(ctx, {
				project: slug,
				collection,
			})
			expect(views.relationCandidates(copy, slug, collection)).toEqual(
				found.documents,
			)
		}
	})

	it('shows every document', async () => {
		for (const id of copy.documents.keys()) {
			expect(views.getDocument(copy, id)).toEqual(
				await service.getDocument(ctx, { id }),
			)
		}
	}, 60_000)

	const values: Record<string, unknown[]> = {
		title: ['apple', 'Banana 1', 'zzz'],
		tags: ['t1', 'all'],
		created_at: ['2000-01-01', '2999-01-01'],
		updated_at: ['2000-01-01'],
		Words: ['apple', 'éclair', 'APPLE PIE'],
		Number: [0, 2, -3],
		Checked: [true, false],
		Date: ['2026-03-13', '2026-05-01'],
		Url: ['https://example.com/3', 'example'],
		State: ['Open', 'done'],
		Tags2: ['a', 'c'],
		Links: ['nothing'],
	}

	const compare = async (
		query: {
			filters?: Filter[]
			sort?: { field: string; direction?: 'asc' | 'desc' }
			limit?: number
		},
		collection = rows,
		project = 'main',
	) => {
		const server = await service
			.queryCollection(ctx, { project, collection, ...query })
			.then(
				({ next_cursor: _, ...found }: Record<string, unknown>) => found,
				(error: Error) => error.message,
			)
		let local: unknown
		try {
			local = views.queryCollection(copy, collection, query)
		} catch (error) {
			local = (error as Error).message
		}
		expect(local, JSON.stringify(query)).toEqual(server)
	}

	it.each(Object.keys(values))(
		'filters and sorts on %s',
		async (field) => {
			for (const direction of ['asc', 'desc'] as const) {
				await compare({ sort: { field, direction }, limit: 200 })
			}
			for (const op of ['eq', 'neq', 'contains', 'before', 'after'] as const) {
				for (const value of values[field] ?? []) {
					await compare({ filters: [{ field, op, value }] })
				}
			}
			await compare({ filters: [{ field, op: 'in', value: values[field] }] })
			for (const value of [true, false]) {
				await compare({ filters: [{ field, op: 'is_empty', value }] })
			}
		},
		60_000,
	)

	it('pages, combines filters and refuses gone fields', async () => {
		for (const limit of [1, 49, 50, 51, 200]) await compare({ limit })
		await compare({
			filters: [
				{ field: 'title', op: 'contains', value: 'apple' },
				{ field: 'Number', op: 'after', value: -1 },
			],
			sort: { field: 'Date' },
		})
		await compare({ sort: { field: 'Old' } })
		await compare({ filters: [{ field: 'Text', op: 'eq', value: 'x' }] })
		for (const [project, id] of collections) await compare({}, id, project)
	})

	it('answers random filter combinations as the server does', async () => {
		let seed = 7
		const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
		const pick = <T>(items: readonly T[]) => items[random(items.length)] as T
		const ops = ['eq', 'neq', 'contains', 'before', 'after', 'in', 'is_empty']
		const fields = Object.keys(values)
		// Mostly a value of the field's own, so that much is not refused
		const filter = (): Filter => {
			const field = pick(fields)
			const op = pick(ops)
			const own = values[field] as unknown[]
			const value =
				op === 'is_empty'
					? pick([true, false])
					: op === 'in'
						? [pick(own), pick(own)]
						: pick(own)
			return { field, op, value }
		}
		for (let i = 0; i < 300; i++) {
			await compare({
				filters: Array.from({ length: 1 + random(3) }, filter),
				...(random(2) && {
					sort: { field: pick(fields), direction: pick(['asc', 'desc']) },
				}),
				limit: pick([1, 20, 200]),
			})
		}
	}, 60_000)
})
