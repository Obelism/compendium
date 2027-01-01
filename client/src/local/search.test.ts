import { describe, expect, it } from 'vitest'
import type { SyncDocument } from '../../../src/service/sync-types'
import { search } from './search'
import type { Copy } from './types'

const page = (title: string, part: Partial<SyncDocument> = {}) =>
	({
		id: title,
		project_id: 'p',
		folder_id: null,
		collection_id: null,
		title,
		body: '',
		properties: {},
		tags: [],
		updated_at: '2026-01-01',
		archived_at: null,
		...part,
	}) as SyncDocument

const copyOf = (rows: SyncDocument[], fields = ['f']) =>
	({
		projects: [{ id: 'p', slug: 'p', parent_id: null }],
		folders: [],
		collections: [
			{ id: 'c', fields: fields.map((id) => ({ id, type: 'text' })) },
		],
		documents: new Map(rows.map((row) => [row.id, row])),
	}) as unknown as Copy

const titles = (rows: SyncDocument[], query: string) =>
	search(copyOf(rows), query).results.map((found) => found.title)

describe('local search', () => {
	it('takes words as beginnings, without case and accents', () => {
		const rows = [
			page('Überblick', { body: 'Le café où `order_lines` (v1.2) 🚀東京' }),
		]
		for (const query of ['uber', 'CAFE ou', 'order lin', 'v1.2', '東京']) {
			expect(titles(rows, query), query).toHaveLength(1)
		}
		expect(titles(rows, 'blick')).toEqual([])
		expect(titles(rows, 'café thee')).toEqual([])
		expect(titles(rows, '"*')).toEqual([])
	})

	it('puts the exact title first, then titles, tags and body', () => {
		const rows = [
			page('Body', { body: 'order' }),
			page('Tag', { tags: ['order'] }),
			page('Order storage'),
			page('Order'),
		]
		expect(titles(rows, 'order')).toEqual([
			'Order',
			'Order storage',
			'Tag',
			'Body',
		])
	})

	it('marks matches in a window of the body', () => {
		const body = `${'one '.repeat(30)}the needle${' two'.repeat(30)}`
		const [found] = search(copyOf([page('a', { body })]), 'need').results
		expect(found?.snippet).toBe(
			`…one one one the [needle]${' two'.repeat(11)}…`,
		)
	})

	it('reads a page again when its fields change', () => {
		const rows = [page('a', { collection_id: 'c', properties: { f: 'newt' } })]
		expect(search(copyOf(rows), 'newt').results).toHaveLength(1)
		expect(search(copyOf(rows, []), 'newt').results).toHaveLength(0)
	})
})
