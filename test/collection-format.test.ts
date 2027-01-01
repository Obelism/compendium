import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import {
	conditionText,
	newFilter,
	opsOf,
	queryFilter,
	shortDate,
	singular,
	sortText,
	statusTone,
} from '../client/src/collection/format'
import { ctx, newProject } from './helpers'

describe('collection page text', () => {
	it('names one row of a plural collection', () => {
		expect(
			['Decisions', 'Resources', 'Entries', 'Boxes', 'Meeting notes'].map(
				singular,
			),
		).toEqual(['decision', 'resource', 'entry', 'box', 'meeting note'])
		expect(
			['Status', 'Inventory', 'News', 'Analysis', 'Q&As', 'CRM'].map(singular),
		).toEqual([null, null, null, null, null, null])
	})

	it('shows the year only when it is not the current one', () => {
		const now = new Date('2026-06-01T12:00:00Z')
		expect(shortDate('2026-12-31', now)).toBe('31 Dec')
		expect(shortDate('2025-01-02', now)).toBe('2 Jan 2025')
		expect(shortDate('soon', now)).toBe('soon')
	})

	it('reads conditions and sorts as sentences', () => {
		expect(
			conditionText({ field: 'Status', op: 'eq', value: 'Proposed' }, 'select'),
		).toBe('Status is Proposed')
		expect(
			conditionText({ field: 'Done', op: 'neq', value: 'true' }, 'checkbox'),
		).toBe('Done is not checked')
		expect(
			conditionText({ field: 'Size', op: 'before', value: '3' }, 'number'),
		).toBe('Size is below 3')
		expect(sortText({ field: 'created_at', direction: 'desc' })).toBe(
			'Newest first',
		)
		expect(sortText({ field: 'title', direction: 'asc' })).toBe('Title, A to Z')
	})

	it('names "-ie" words', () => {
		expect(['Movies', 'Cookies', 'Pies', 'Series'].map(singular)).toEqual([
			'movie',
			'cookie',
			'pie',
			null,
		])
	})

	it('filters a checkbox by what its chip says', async () => {
		const project = await newProject()
		await service.createCollection(ctx, {
			project,
			name: 'Tasks',
			fields: [{ name: 'Done', type: 'checkbox' }],
		})
		for (const [title, properties] of [
			['yes', { Done: true }],
			['no', { Done: false }],
			['empty', {}],
		] as const) {
			await service.createDocument(ctx, {
				project,
				collection: 'Tasks',
				title,
				properties,
			})
		}
		const results = await Promise.all(
			opsOf('Done', 'checkbox').map(async (op) => {
				const filter = { ...newFilter('Done', 'checkbox'), op }
				const { rows } = await service.queryCollection(ctx, {
					project,
					collection: 'Tasks',
					filters: [queryFilter(filter, 'checkbox')],
				})
				return [
					conditionText(filter, 'checkbox'),
					rows.map((r) => r.title).sort(),
				]
			}),
		)
		expect(results).toEqual([
			['Done is checked', ['yes']],
			['Done is not checked', ['empty', 'no']],
		])
	})

	it('tones statuses', () => {
		expect(['Accepted', 'In progress', 'Rejected'].map(statusTone)).toEqual([
			'plain',
			'warn',
			'neutral',
		])
	})
})
