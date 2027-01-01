import { diff, type Hunk } from '../diff'

const sameHunk = (a: Hunk<string>, b: Hunk<string>) =>
	a.start === b.start &&
	a.end === b.end &&
	a.items.length === b.items.length &&
	a.items.every((line, i) => line === b.items[i])

function apply(
	base: string[],
	mine: string[],
	theirs: string[],
): string[] | null {
	const ours = diff(base, mine)
	const other = diff(base, theirs)
	if (!ours || !other) return null

	const added: Hunk<string>[] = []
	for (const hunk of other) {
		if (ours.some((mineHunk) => sameHunk(mineHunk, hunk))) continue
		if (ours.some((m) => m.start <= hunk.end && hunk.start <= m.end))
			return null
		added.push(hunk)
	}
	const all = [...ours, ...added].sort((a, b) => a.start - b.start)
	const out: string[] = []
	let done = 0
	for (const hunk of all) {
		out.push(...base.slice(done, hunk.start), ...hunk.items)
		done = hunk.end
	}
	out.push(...base.slice(done))
	return out
}

// Line-based three-way merge. null when the changes overlap or touch, or when
// repeated lines allow more than one result.
export function merge3(
	base: string,
	mine: string,
	theirs: string,
): string | null {
	if (mine === theirs || theirs === base) return mine
	if (mine === base) return theirs
	const lines = (text: string) => text.split('\n')
	const was = lines(base)
	const ours = lines(mine)
	const other = lines(theirs)
	const merged = apply(was, ours, other)?.join('\n')
	if (merged === undefined) return null
	// Repeats are matched from the other end here
	const back = apply(was.toReversed(), ours.toReversed(), other.toReversed())
	return back?.toReversed().join('\n') === merged ? merged : null
}
