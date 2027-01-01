// Pages with text not sent, laid over the copy so that every view has them
import { toRow } from './engine'
import { equal } from './equal'
import type { Copy, Doc } from './types'

// Typing redoes the views once it pauses
const TYPED_AFTER = 1000

let pages: Doc[] = []
let next: Doc[] = []
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const listed = (all: Doc[]) =>
	JSON.stringify(
		all.map((page) => ({
			...page,
			title: '',
			body: '',
			properties: {},
			updated_at: '',
		})),
	)

const apply = () => {
	pages = next
	for (const listener of listeners) listener()
}

export function publish(given: Doc[]) {
	next = given
	clearTimeout(timer)
	if (equal(given, pages)) return
	if (listed(given) === listed(pages)) timer = setTimeout(apply, TYPED_AFTER)
	else apply()
}

export function watchUnsent(listener: () => void) {
	listeners.add(listener)
	return () => {
		listeners.delete(listener)
	}
}

const laid = new WeakMap<Copy, { pages: Doc[]; copy: Copy }>()

export function withUnsent(copy: Copy): Copy {
	if (!pages.length) return copy
	const held = laid.get(copy)
	if (held?.pages === pages) return held.copy
	const documents = new Map(copy.documents)
	for (const page of pages) {
		const row = toRow(copy, page, copy.documents.get(page.id))
		if (row) documents.set(row.id, row)
	}
	const out = { ...copy, documents }
	laid.set(copy, { pages, copy: out })
	return out
}
