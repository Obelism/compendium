// Search and backlinks over a synced copy find what the server's endpoints do
import { beforeAll, describe, expect, it } from 'vitest'
import { search } from '../client/src/local/search'
import type { Copy } from '../client/src/local/types'
import { backlinks } from '../client/src/local/views'
import * as service from '../src/service'
import type { Context } from '../src/service/context'
import { SHARED_SLUG } from '../src/service/shared'
import type { SyncDocument, SyncSnapshot } from '../src/service/sync-types'
import { ctx } from './helpers'

const web: Context = { ...ctx, source: 'web' }

let seed = 11
const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
const pick = <T>(items: readonly T[]) => items[random(items.length)] as T
const some = <T>(count: number, make: () => T) =>
	Array.from({ length: count }, make)

const WORDS =
	'backup Backups back restore café CAFÉ naïve Zürich Straße geïnstalleerd één reçu Noël order_lines camelCase v1.2.0 3.14 2026 e-mail it’s 東京 東京都 中文内容 がぎ 한글'.split(
		' ',
	)
const BETWEEN = [' ', ' ', ', ', '. ', '\n\n## ', ' **', '](/a?b=1) ', ' 🚀 ']
const text = (length: number) =>
	some(length, () => pick(WORDS) + pick(BETWEEN)).join('')

const SLUGS = ['main', 'child', 'other', SHARED_SLUG]
const ids: string[] = []
let copy: Copy

async function copyOf(): Promise<Copy> {
	const snapshot = (await service.syncSnapshot(ctx, {})) as Extract<
		SyncSnapshot,
		{ documents: unknown }
	>
	const documents = new Map<string, SyncDocument>()
	let wanted = snapshot.documents.map(([id]) => id)
	while (wanted.length) {
		const result = await service.syncDocuments(ctx, { ids: wanted })
		for (const row of result.documents) documents.set(row.id, row)
		wanted = result.pending
	}
	const { projects, folders, collections } = snapshot
	return { projects, folders, collections, documents }
}

beforeAll(async () => {
	for (const slug of SLUGS) {
		if (slug !== SHARED_SLUG) {
			await service.createProject(ctx, {
				name: slug,
				slug,
				template: false,
				...(slug === 'child' && { parent: 'main' }),
			})
		}
		await service.createCollection(ctx, {
			project: slug,
			name: 'Rows',
			fields: [
				{ name: 'Text', type: 'text' },
				{ name: 'State', type: 'select', options: ['Überholt', 'Done'] },
				{ name: 'Links', type: 'relation' },
			],
		})
	}
	// Every project can point at these
	const shared: string[] = []
	// Fewer than the server returns at most, so nothing is cut off
	for (let i = 0; i < 48; i++) {
		const slug = SLUGS[i % SLUGS.length] as string
		const link = ids.length && !random(2) ? `[see](/d/${pick(ids)})` : ''
		const { id } = await service.createDocument(web, {
			project: slug,
			title: text(1 + random(3)).trim(),
			body: `${link}\n${text(random(30))}`,
			tags: some(random(3), () => pick(WORDS)),
			...(i % 3 === 0 && {
				collection: 'Rows',
				properties: {
					Text: text(random(3)),
					State: pick(['Überholt', 'Done']),
					...(shared.length && { Links: [pick(shared)] }),
				},
			}),
		})
		ids.push(id)
		if (slug === SHARED_SLUG) shared.push(id)
	}
	await service.archiveDocument(web, { id: ids[5] as string })
	copy = await copyOf()
}, 120_000)

describe('the local copy', () => {
	it('finds the pages the server finds', async () => {
		const cut = (word: string) => word.slice(0, 1 + random(word.length))
		const plain = (word: string) =>
			word
				.normalize('NFD')
				.replace(/[\u0300-\u036f]/g, '')
				.normalize('NFC')
		const queries = [
			...WORDS,
			...WORDS.map((word) => plain(word).toUpperCase()),
			...some(300, () => `${cut(pick(WORDS))}${pick(BETWEEN)}${pick(WORDS)}`),
			...some(100, () => `${cut(pick(WORDS))} ${pick(['Done', 'uberholt'])}`),
		]
		let found = 0
		for (const query of queries) {
			const project = random(2) ? pick(SLUGS) : undefined
			const input = { text: query, project, limit: 50 }
			const theirs = await service.search(ctx, input)
			const ours = search(copy, query, input)
			expect(
				ours.results.map((page) => page.id).sort(),
				JSON.stringify(input),
			).toEqual(theirs.results.map((page) => page.id).sort())
			found += ours.results.length
		}
		// Not for both finding nothing
		expect(found).toBeGreaterThan(2000)
	}, 300_000)

	it('lists the backlinks the server lists', async () => {
		let links = 0
		for (const id of ids) {
			const theirs = await service.backlinks(ctx, { id })
			expect(backlinks(copy, id), id).toEqual(theirs)
			links += theirs.documents.length
		}
		expect(links).toBeGreaterThan(20)
	}, 120_000)
})
