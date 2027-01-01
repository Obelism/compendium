import { diff } from '../diff'
import { safeUrl } from '../url'

// The one range that turns `from` into `to`, never splitting a pair
export function minimalChange(from: string, to: string) {
	if (from === to) return null
	const max = Math.min(from.length, to.length)
	let start = 0
	while (start < max && from[start] === to[start]) start++
	let end = 0
	while (end < max - start && from.at(-1 - end) === to.at(-1 - end)) end++
	const splits = (text: string, at: number) =>
		/^(?:[\ud800-\udbff][\udc00-\udfff]|\r\n)$/.test(text.slice(at - 1, at + 1))
	while (start > 0 && (splits(from, start) || splits(to, start))) start--
	while (
		end > 0 &&
		(splits(from, from.length - end) || splits(to, to.length - end))
	)
		end--
	return {
		from: start,
		to: from.length - end,
		insert: to.slice(start, to.length - end),
	}
}

type Change = { from: number; to: number; insert: string }

function ranges(from: string[], to: string[], offset: number): Change[] | null {
	let index = 0
	let pos = offset
	const skip = (end: number) => {
		while (index < end) pos += from[index++]?.length ?? 0
		return pos
	}
	return (
		diff(from, to)?.map((hunk) => ({
			from: skip(hunk.start),
			to: skip(hunk.end),
			insert: hunk.items.join(''),
		})) ?? null
	)
}

// A change per place that differs, so a caret or undo step between two of
// them is left where it is
export function minimalChanges(from: string, to: string): Change[] {
	const lines = (text: string) => text.match(/[^\n]*\n|[^\n]+/g) ?? []
	// Code points, with "\r\n" as one
	const chars = (text: string) => text.match(/\r\n|[\s\S]/gu) ?? []
	const byLine = ranges(lines(from), lines(to), 0)
	if (!byLine) {
		const change = minimalChange(from, to)
		return change ? [change] : []
	}
	return byLine.flatMap(
		(change) =>
			ranges(
				chars(from.slice(change.from, change.to)),
				chars(change.insert),
				change.from,
			) ?? [change],
	)
}

export const escapeLabel = (label: string) =>
	label.replace(/[\r\n]+/g, ' ').replace(/[\\[\]`|<]/g, '\\$&')

export function linkMarkdown(label: string, url: string) {
	let depth = 0
	for (const char of url) {
		if (char === '(') depth++
		else if (char === ')' && --depth < 0) break
	}
	const target = depth ? `<${url.replace(/[<>]/g, encodeURIComponent)}>` : url
	return `[${label}](${target})`
}

export const webUrl = (text: string) =>
	/^(https?:\/\/|mailto:)/i.test(text) && safeUrl(text) === text
