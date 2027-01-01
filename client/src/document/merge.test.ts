import { describe, expect, it } from 'vitest'
import { merge3 } from './merge'

const base = ['one', 'two', 'three', 'four', 'five'].join('\n')
const edit = (from: string, to: string, text = base) => text.replace(from, to)

describe('merge3', () => {
	it('takes the only side that changed', () => {
		expect(merge3(base, base, edit('two', '2'))).toBe(edit('two', '2'))
		expect(merge3(base, edit('two', '2'), base)).toBe(edit('two', '2'))
	})

	it('combines separate changes, in either order', () => {
		const mine = edit('one', 'ONE')
		const theirs = edit('five', 'FIVE\nsix')
		const merged = 'ONE\ntwo\nthree\nfour\nFIVE\nsix'
		expect(merge3(base, mine, theirs)).toBe(merged)
		expect(merge3(base, theirs, mine)).toBe(merged)
	})

	it('combines a deletion with an insertion elsewhere', () => {
		const mine = edit('two\n', '')
		const theirs = edit('four', 'four\nhalf')
		expect(merge3(base, mine, theirs)).toBe('one\nthree\nfour\nhalf\nfive')
	})

	it('accepts the same change on both sides once', () => {
		const both = edit('two', '2')
		const theirs = edit('five', '5', both)
		expect(merge3(base, both, theirs)).toBe(theirs)
	})

	it.each([
		['the same line', edit('two', '2'), edit('two', 'II')],
		['adjacent lines', edit('two', '2'), edit('three', '3')],
		['two insertions in one place', `${base}\nmine`, `${base}\ntheirs`],
		['an edit under a deletion', edit('two\nthree\n', ''), edit('three', '3')],
		['an append after an edited last line', edit('five', '5'), `${base}\nsix`],
	])('refuses %s', (_, mine, theirs) => {
		expect(merge3(base, mine, theirs)).toBeNull()
		expect(merge3(base, theirs, mine)).toBeNull()
	})

	it('refuses when repeated lines leave open whose edit is whose', () => {
		// Both add an "x": one of the two would be dropped
		expect(
			merge3('c\nx\nb\na\n\nc', 'x\nx\nb\na\na\n\nc', 'c\nx\nx\nb\na\n\nc'),
		).toBeNull()
	})

	it('keeps every line of random separate edits', () => {
		let seed = 1
		const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n
		for (let run = 0; run < 200; run++) {
			const lines = Array.from({ length: 40 }, (_, i) => `line ${i % 7}`)
			const mine = [...lines]
			const theirs = [...lines]
			const a = random(15)
			const b = 22 + random(15)
			mine.splice(a, random(3), ...Array(random(3)).fill('mine'))
			theirs.splice(b, random(3), ...Array(random(3)).fill('theirs'))
			const expected = [...theirs]
			const removed = lines.length - mine.length
			expected.splice(0, 20, ...mine.slice(0, 20 - removed))
			expect(merge3(lines.join('\n'), mine.join('\n'), theirs.join('\n'))).toBe(
				expected.join('\n'),
			)
		}
	})
})
