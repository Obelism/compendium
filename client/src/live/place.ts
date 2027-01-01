import type { Pos } from '../../../src/app/live-types'

const AROUND = 24
export const RANGE = 4000

function hash(text: string, from: number, to: number) {
	let value = 0x811c9dc5
	const end = Math.min(text.length, to)
	for (let i = Math.max(0, from); i < end; i++) {
		value = Math.imul(value ^ text.charCodeAt(i), 0x01000193)
	}
	return value >>> 0
}

export const posOf = (text: string, at: number): Pos => ({
	at,
	before: hash(text, at - AROUND, at),
	after: hash(text, at, at + AROUND),
})

// Never between the halves of a surrogate pair
export function whole(text: string, at: number) {
	const low = text.charCodeAt(at)
	const high = text.charCodeAt(at - 1)
	const split =
		low >= 0xdc00 && low <= 0xdfff && high >= 0xd800 && high <= 0xdbff
	return split ? at - 1 : at
}

/** Where the position is in this text, which may not be the text it was read in */
export function place(text: string, pos: Pos) {
	const at = Math.min(pos.at, text.length)
	let half: number | undefined
	for (let far = 0; far <= RANGE; far++) {
		for (const near of far ? [at - far, at + far] : [at]) {
			if (near < 0 || near > text.length) continue
			const before = hash(text, near - AROUND, near) === pos.before
			const after = hash(text, near, near + AROUND) === pos.after
			if (before && after) return { at: whole(text, near), exact: true }
			if (before || after) half ??= near
		}
	}
	return { at: whole(text, half ?? at), exact: false }
}
