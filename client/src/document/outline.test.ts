import { describe, expect, it } from 'vitest'
import { activeHeading, outline } from './outline'

const heading = (level: number, text = `h${level}`) => ({
	level,
	text,
	pos: 0,
})

describe('outline', () => {
	it('indents relative to the smallest level present', () => {
		expect(
			outline([heading(3), heading(2), heading(3)]).map((h) => h.indent),
		).toEqual([1, 0, 1])
	})

	it('leaves out levels below 3 and empty headings', () => {
		expect(
			outline([heading(1), heading(4), heading(2, ''), heading(3)]).map(
				(h) => h.text,
			),
		).toEqual(['h1', 'h3'])
	})
})

describe('activeHeading', () => {
	const at = { line: 100, bottom: 800, atEnd: false }

	it('is the last heading above the line', () => {
		expect(activeHeading([-400, 20, 500], at)).toBe(1)
	})

	it('is the first before any has reached the line', () => {
		expect(activeHeading([300, 900], at)).toBe(0)
	})

	it('is the last one in view at the end of the scroll', () => {
		expect(activeHeading([-400, 300, 700], { ...at, atEnd: true })).toBe(2)
	})
})
