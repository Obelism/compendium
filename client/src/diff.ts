export type Hunk<T> = { start: number; end: number; items: T[] }

// Past this many edits the two are too far apart to be worth it
const MAX_EDITS = 2000

const at = (row: Map<number, number>, k: number) => row.get(k) ?? 0

// Myers' shortest edit script, as replaced ranges of `base`. null past the cap.
export function diff<T>(base: T[], next: T[]): Hunk<T>[] | null {
	let head = 0
	while (head < base.length && head < next.length && base[head] === next[head])
		head++
	let tail = 0
	while (
		tail < base.length - head &&
		tail < next.length - head &&
		base.at(-1 - tail) === next.at(-1 - tail)
	)
		tail++
	const a = base.slice(head, base.length - tail)
	const b = next.slice(head, next.length - tail)
	if (!a.length && !b.length) return []

	const max = Math.min(a.length + b.length, MAX_EDITS)
	const trace: Map<number, number>[] = []
	let row = new Map([[1, 0]])
	let found = -1
	for (let d = 0; d <= max && found < 0; d++) {
		trace.push(row)
		const now = new Map<number, number>()
		for (let k = -d; k <= d; k += 2) {
			const down = k === -d || (k !== d && at(row, k - 1) < at(row, k + 1))
			let x = down ? at(row, k + 1) : at(row, k - 1) + 1
			while (x < a.length && x - k < b.length && a[x] === b[x - k]) x++
			now.set(k, x)
			if (x >= a.length && x - k >= b.length) {
				found = d
				break
			}
		}
		row = now
	}
	if (found < 0) return null

	const hunks: Hunk<T>[] = []
	let x = a.length
	let y = b.length
	for (let d = found; d > 0; d--) {
		const before = trace[d] ?? row
		const k = x - y
		const down = k === -d || (k !== d && at(before, k - 1) < at(before, k + 1))
		const fromK = down ? k + 1 : k - 1
		const fromX = at(before, fromK)
		const fromY = fromX - fromK
		const edit: Hunk<T> = down
			? { start: fromX, end: fromX, items: b.slice(fromY, fromY + 1) }
			: { start: fromX, end: fromX + 1, items: [] }
		const later = hunks[0]
		if (later && later.start === edit.end) {
			later.start = edit.start
			later.items.unshift(...edit.items)
		} else hunks.unshift(edit)
		x = fromX
		y = fromY
	}
	return hunks.map((hunk) => ({
		...hunk,
		start: hunk.start + head,
		end: hunk.end + head,
	}))
}
