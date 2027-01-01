import { describe, expect, it } from 'vitest'
import { highlight } from './highlight'

const marked = (snippet: string, query: string) =>
	highlight(snippet, query)
		.filter((part) => part.match)
		.map((part) => part.text)

const plain = (snippet: string, query: string) =>
	highlight(snippet, query)
		.map((part) => part.text)
		.join('')

describe('highlight', () => {
	it('marks whole words the query is a prefix of, and drops the markers', () => {
		expect(marked('[Backups] run, then [restore]', 'backup rest')).toEqual([
			'Backups',
			'restore',
		])
		expect(plain('…[Backups] run', 'backup')).toBe('…Backups run')
	})

	it('ignores case and diacritics', () => {
		expect(marked('The [Café] menu', 'cafe')).toEqual(['Café'])
		expect(marked('[naive]', 'NAÏVE')).toEqual(['naive'])
	})

	it('keeps brackets that are part of the page', () => {
		expect(plain('a [sic] and run[backup](now)', 'backup')).toBe(
			'a [sic] and runbackup(now)',
		)
		expect(marked('run[backup](now)', 'backup')).toEqual(['backup'])
	})

	it('reduces links to their text', () => {
		expect(plain('see [the docs](/d/1), ![a map](/m.png).', 'x')).toBe(
			'see the docs, a map.',
		)
		expect(plain('[[backup]](/d/2) [the [backup] docs](/d/1)', 'backup')).toBe(
			'backup the backup docs',
		)
		expect(marked('[[backup]](/d/2)', 'backup')).toEqual(['backup'])
		expect(plain('[docs](https://a.test/[backup]_(1) "T") on', 'backup')).toBe(
			'docs on',
		)
	})

	it('reduces links the snippet cuts off', () => {
		expect(plain('see [the docs](https://a.te…', 'x')).toBe('see the docs…')
		expect(plain('…docs](/d/1) and [more…', 'x')).toBe('…docs and more…')
	})

	it('leaves out a leading list marker', () => {
		expect(plain('- [backup] daily', 'backup')).toBe('backup daily')
		expect(plain('…12. step - two', 'x')).toBe('…step - two')
		expect(plain('* [ ] task', 'x')).toBe('task')
	})

	it('stays fast on hostile input', () => {
		const start = performance.now()
		for (const piece of ['[', '](', '[a](', '- ', '(', '[[a]']) {
			highlight(piece.repeat(20_000), 'a')
		}
		expect(performance.now() - start).toBeLessThan(1000)
	})

	it('returns markup as text', () => {
		expect(highlight('<b>[x]</b>', 'x')).toEqual([
			{ text: '<b>', match: false },
			{ text: 'x', match: true },
			{ text: '</b>', match: false },
		])
	})

	it('leaves out Markdown marks', () => {
		expect(plain('…end. ## Run **the** [backup] with `npm`', 'backup')).toBe(
			'…end. Run the backup with npm',
		)
	})
})
