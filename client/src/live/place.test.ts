import { describe, expect, it } from 'vitest'
import { place, posOf, RANGE, whole } from './place'

const TEXT = 'The first line.\nThe second line, where they are.\nThe last one.'
const AT = TEXT.indexOf('where')

const found = (text: string, at = AT, from = TEXT) =>
	place(text, posOf(from, at))

describe('placing', () => {
	it('is exact in the same text', () => {
		for (const at of [0, 1, AT, TEXT.length]) {
			expect(found(TEXT, at)).toEqual({ at, exact: true })
		}
	})

	it('follows text inserted and deleted well before', () => {
		const typed = 'Typed above, not yet saved.\n'
		expect(found(typed + TEXT)).toEqual({ at: AT + typed.length, exact: true })
		const shorter = TEXT.replace('first ', '')
		expect(found(shorter)).toEqual({ at: AT - 6, exact: true })
	})

	it('holds on to one side when the other changed', () => {
		const after = TEXT.replace('where', 'there where')
		expect(found(after)).toEqual({ at: AT, exact: false })
		const before = TEXT.replace('second', '2nd')
		expect(found(before)).toEqual({ at: AT - 3, exact: false })
	})

	it('finds a position read in text it does not have yet', () => {
		const theirs = TEXT.replace('where', 'right where')
		const at = theirs.indexOf(' where')
		expect(found(TEXT, at, theirs)).toEqual({ at: AT - 1, exact: false })
	})

	it('survives the text around it being deleted', () => {
		const at = place('The first line.', posOf(TEXT, AT)).at
		expect(at).toBeLessThanOrEqual('The first line.'.length)
	})

	it('takes the nearest of repeated text', () => {
		const text = 'the same words over and over again, '.repeat(40)
		const at = 36 * 20 + 5
		expect(found(text, at, text)).toEqual({ at, exact: true })
		const moved = found(`ab${text}`, at, text)
		expect(moved.exact).toBe(true)
		expect(moved.at).toBe(at + 2)
	})

	it('never splits a surrogate pair', () => {
		const text = 'long enough that nothing here is near the start: 😀😀'
		const first = text.indexOf('😀')
		expect(whole(text, first + 1)).toBe(first)
		expect(whole(text, first + 2)).toBe(first + 2)
		expect(place('😀', { at: 1, before: 0, after: 0 }).at).toBe(0)
		expect(found(`x${text}`, first + 2, text)).toEqual({
			at: first + 3,
			exact: true,
		})
	})

	it('copes with the ends and with nothing', () => {
		expect(found('', 0, '')).toEqual({ at: 0, exact: true })
		expect(found('', AT)).toEqual({ at: 0, exact: false })
		expect(found('new', 0, '')).toEqual({ at: 0, exact: false })
		expect(found(`more ${TEXT}`, TEXT.length)).toEqual({
			at: TEXT.length + 5,
			exact: true,
		})
	})

	it('looks only so far', () => {
		const far = 'x'.repeat(RANGE + 100) + TEXT
		expect(found(far).exact).toBe(false)
		expect(found(far).at).toBeLessThanOrEqual(far.length)
	})

	it('is quick in a long document that has neither side', () => {
		const text = 'Some ordinary words here. '.repeat(8000)
		const pos = { at: 100_000, before: 1, after: 2 }
		const started = performance.now()
		for (let i = 0; i < 10; i++) place(text, pos)
		expect(performance.now() - started).toBeLessThan(1000)
	})
})
