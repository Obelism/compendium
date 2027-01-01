import { describe, expect, it } from 'vitest'
import { collapse } from './timeline'

const change = (version: number, author: string, day = 10, source = 'web') => ({
	version,
	author,
	source,
	created_at: new Date(2026, 0, day, 12, version).toISOString(),
})

const versions = (changes: ReturnType<typeof change>[]) =>
	collapse(changes).map((c) => c.version)

describe('collapse', () => {
	it('shows a run by one author on one day as its newest change', () => {
		expect(versions([change(4, 'a'), change(3, 'a'), change(2, 'b')])).toEqual([
			4, 2,
		])
	})

	it('keeps another day apart', () => {
		expect(versions([change(3, 'a', 11), change(2, 'a')])).toEqual([3, 2])
	})

	it('treats agents as one author, whoever they act for', () => {
		expect(
			versions([
				change(4, 'a', 10, 'mcp'),
				change(3, 'b', 10, 'mcp'),
				change(2, 'b'),
			]),
		).toEqual([4, 2])
	})

	it('keeps the creation', () => {
		expect(versions([change(2, 'a'), change(1, 'a')])).toEqual([2, 1])
	})
})
