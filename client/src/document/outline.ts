import type { Heading } from '../editor/parser'

export type Entry = Heading & { indent: number }

export function outline(headings: Heading[]): Entry[] {
	const shown = headings.filter(({ level, text }) => level <= 3 && text)
	const top = Math.min(...shown.map(({ level }) => level))
	return shown.map((heading) => ({ ...heading, indent: heading.level - top }))
}

/**
 * The last heading above `line`. At the end of the scroll the headings below it
 * can't get there, so the last one above `bottom` counts.
 */
export function activeHeading(
	tops: number[],
	{ line, bottom, atEnd }: { line: number; bottom: number; atEnd: boolean },
) {
	const limit = atEnd ? bottom : line
	return Math.max(
		0,
		tops.findLastIndex((top) => top <= limit),
	)
}
