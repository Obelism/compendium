import {
	Annotation,
	EditorSelection,
	StateEffect,
	StateField,
	type Extension,
	type Transaction,
} from '@codemirror/state'
import {
	BlockType,
	EditorView,
	layer,
	RectangleMarker,
	ViewPlugin,
	type LayerMarker,
	type ViewUpdate,
} from '@codemirror/view'
import type { Caret, Where } from '../../../src/app/live-types'
import type { Tint } from '../icons'
import { place, posOf, whole } from '../live/place'
import { revealField } from './reveal'

export const external = Annotation.define<boolean>()

export type RemoteCaret = {
	id: string
	label: string
	tint: Tint
	caret: Caret
}

type Placed = RemoteCaret & {
	anchor: number
	head: number
	exact: boolean
	key: string
}

export const setCarets = StateEffect.define<RemoteCaret[]>()

const keyOf = ({ anchor, head }: Caret) =>
	[anchor, head].flatMap((pos) => [pos.at, pos.before, pos.after]).join()

function placed(text: string, remote: RemoteCaret): Placed {
	const anchor = place(text, remote.caret.anchor)
	const head = place(text, remote.caret.head)
	return {
		...remote,
		anchor: anchor.at,
		head: head.at,
		exact: anchor.exact && head.exact,
		key: keyOf(remote.caret),
	}
}

function mapped(caret: Placed, tr: Transaction, text: () => string): Placed {
	const theirs = !!tr.annotation(external)
	// A merge may bring the text the position was read in
	if (theirs && !caret.exact) {
		const again = placed(text(), caret)
		if (again.exact) return again
	}
	// What they typed goes before their caret, what is typed here after it
	const assoc = theirs ? 1 : -1
	// Only the characters around it: this runs on every keystroke
	const map = (at: number) => {
		const next = tr.changes.mapPos(at, assoc)
		const from = Math.max(0, next - 1)
		return from + whole(tr.state.sliceDoc(from, next + 1), next - from)
	}
	return { ...caret, anchor: map(caret.anchor), head: map(caret.head) }
}

export const caretField = StateField.define<readonly Placed[]>({
	create: () => [],
	update(carets, tr) {
		let read: string | undefined
		const text = () => (read ??= tr.state.sliceDoc())
		if (tr.docChanged) carets = carets.map((one) => mapped(one, tr, text))
		for (const effect of tr.effects) {
			if (!effect.is(setCarets)) continue
			const held = new Map(carets.map((one) => [one.id, one]))
			carets = effect.value.map((remote) => {
				const known = held.get(remote.id)
				return known?.key === keyOf(remote.caret)
					? { ...known, label: remote.label, tint: remote.tint }
					: placed(text(), remote)
			})
		}
		return carets
	},
})

export const headBottom = () =>
	document.querySelector('.page-head')?.getBoundingClientRect().bottom ?? 0

export function whereIn(view: EditorView): Where {
	const { state } = view
	const { focused, held } = state.field(revealField)
	const { anchor, head } = state.selection.main
	const text = state.sliceDoc()
	const content = view.contentDOM.getBoundingClientRect()
	const top = view.posAtCoords(
		{ x: content.left + 20, y: headBottom() + 4 },
		false,
	)
	return {
		caret:
			focused || held
				? { anchor: posOf(text, anchor), head: posOf(text, head) }
				: null,
		top: posOf(text, top),
	}
}

const changed = (update: ViewUpdate) =>
	update.docChanged ||
	update.viewportChanged ||
	update.geometryChanged ||
	update.selectionSet ||
	update.startState.field(caretField) !== update.state.field(caretField)

// A rendered table has no place for a caret inside it
function blockAt(view: EditorView, pos: number) {
	const block = view.lineBlockAt(pos)
	const parts = Array.isArray(block.type) ? [...block.type] : [block]
	return parts.find(
		(part) =>
			part.type === BlockType.WidgetRange && pos >= part.from && pos <= part.to,
	)
}

// Not visibleRanges, which leave out what a widget replaces
const inView = ({ viewport }: EditorView, pos: number) =>
	pos >= viewport.from && pos <= viewport.to

type Rect = { left: number; top: number; height: number }

class CaretMarker implements LayerMarker {
	constructor(
		readonly rect: Rect,
		readonly caret: Placed,
		readonly drawn: () => void,
	) {}
	eq(other: CaretMarker) {
		const { rect, caret } = other
		return (
			caret.id === this.caret.id &&
			caret.key === this.caret.key &&
			caret.label === this.caret.label &&
			rect.left === this.rect.left &&
			rect.top === this.rect.top &&
			rect.height === this.rect.height
		)
	}
	draw() {
		const el = document.createElement('div')
		el.className = `kb-caret ${this.caret.tint}`
		el.appendChild(this.label())
		this.position(el)
		this.drawn()
		return el
	}
	update(el: HTMLElement, previous: LayerMarker) {
		const { caret } = previous as CaretMarker
		if (caret.id !== this.caret.id) return false
		// A new label starts fading anew
		if (caret.key !== this.caret.key || caret.label !== this.caret.label) {
			el.replaceChildren(this.label())
		}
		this.position(el)
		this.drawn()
		return true
	}
	private label() {
		const label = document.createElement('span')
		label.className = 'kb-caret-name'
		label.textContent = this.caret.label
		return label
	}
	private position(el: HTMLElement) {
		el.style.left = `${this.rect.left}px`
		el.style.top = `${this.rect.top}px`
		el.style.height = `${this.rect.height}px`
	}
}

// RectangleMarker's own origin, so that both layers agree
function origin(view: EditorView) {
	const rect = view.scrollDOM.getBoundingClientRect()
	return {
		left: rect.left - view.scrollDOM.scrollLeft * view.scaleX,
		top: rect.top - view.scrollDOM.scrollTop * view.scaleY,
	}
}

function caretRect(view: EditorView, { anchor, head }: Placed): Rect | null {
	const base = origin(view)
	const block = blockAt(view, head)
	if (block) {
		return {
			left: view.contentDOM.getBoundingClientRect().left + 4 - base.left,
			top: view.documentTop + block.top - base.top,
			height: block.height,
		}
	}
	const at = view.coordsAtPos(head, head < anchor ? 1 : -1)
	return (
		at && {
			left: at.left - base.left - 1,
			top: at.top - base.top,
			height: at.bottom - at.top,
		}
	)
}

// Labels are aimed once the layer has written them, which is after a microtask
const caretMarkers = (view: EditorView) => {
	const drawn = () => queueMicrotask(() => view.plugin(labels)?.aim())
	return view.state.field(caretField).flatMap((caret) => {
		const rect = inView(view, caret.head) && caretRect(view, caret)
		return rect ? [new CaretMarker(rect, caret, drawn)] : []
	})
}

const selectionMarkers = (view: EditorView) =>
	view.state.field(caretField).flatMap(({ anchor, head, tint }) => {
		if (anchor === head) return []
		const range = EditorSelection.range(
			Math.min(anchor, head),
			Math.max(anchor, head),
		)
		return RectangleMarker.forRange(view, `kb-selection ${tint}`, range)
	})

// A label that would not fit above, or to the right, goes the other way
function aim(view: EditorView) {
	const head = headBottom()
	const right = view.contentDOM.getBoundingClientRect().right
	return [...view.scrollDOM.querySelectorAll<HTMLElement>('.kb-caret')].map(
		(el) => {
			const rect = el.getBoundingClientRect()
			const name = el.firstElementChild as HTMLElement | null
			return {
				el,
				below: rect.top - (name?.offsetHeight ?? 0) < head,
				flipped: rect.left + (name?.offsetWidth ?? 0) > right,
			}
		},
	)
}

const labels = ViewPlugin.fromClass(
	class {
		request = {
			key: 'kb-carets',
			read: aim,
			write: (found: ReturnType<typeof aim>) => {
				for (const { el, below, flipped } of found) {
					el.classList.toggle('below', below)
					el.classList.toggle('flipped', flipped)
				}
			},
		}
		aim = () => {
			if (this.view.state.field(caretField).length)
				this.view.requestMeasure(this.request)
		}
		// The caret takes no pointer events, so that it never blocks a click
		hover = (event: MouseEvent) => {
			if (!this.view.state.field(caretField).length) return
			for (const el of this.view.scrollDOM.querySelectorAll('.kb-caret')) {
				const rect = el.getBoundingClientRect()
				el.classList.toggle(
					'hovered',
					Math.abs(event.clientX - rect.left - 1) < 6 &&
						event.clientY >= rect.top &&
						event.clientY <= rect.bottom,
				)
			}
		}
		constructor(readonly view: EditorView) {
			view.scrollDOM.addEventListener('mousemove', this.hover)
			document.addEventListener('scroll', this.aim, true)
		}
		update(update: ViewUpdate) {
			if (changed(update)) this.aim()
		}
		destroy() {
			this.view.scrollDOM.removeEventListener('mousemove', this.hover)
			document.removeEventListener('scroll', this.aim, true)
		}
	},
)

export const carets: Extension = [
	caretField,
	layer({
		above: true,
		class: 'kb-selections',
		update: changed,
		markers: selectionMarkers,
	}),
	layer({
		above: true,
		class: 'kb-carets',
		update: changed,
		markers: caretMarkers,
	}),
	labels,
]

function lineAt(view: EditorView, pos: number) {
	const at = view.coordsAtPos(pos, 1)
	if (at) return at
	const block = view.lineBlockAt(pos)
	const top = view.documentTop + block.top
	return { top, bottom: top + block.height }
}

function room(scroller: Element) {
	const head = headBottom()
	const viewport = window.visualViewport
	const covers = ['.bottombar', '.kb-toolbar', '.follow-pill'].map(
		(selector) => {
			const rect = document.querySelector(selector)?.getBoundingClientRect()
			// The pill is at the top on wide screens
			return rect?.height && rect.top > head + 100 ? rect.top : Infinity
		},
	)
	const foot = Math.min(
		viewport ? viewport.offsetTop + viewport.height : window.innerHeight,
		scroller.getBoundingClientRect().bottom,
		...covers,
	)
	return { head, foot }
}

// Moves nothing when it is in view already
export function reveal(view: EditorView, pos: number, reading: boolean) {
	const scroller = view.dom.closest('main')
	if (!scroller) return () => {}
	const go = (behavior: ScrollBehavior) => {
		const { head, foot } = room(scroller)
		const line = lineAt(view, Math.min(pos, view.state.doc.length))
		const seen = reading
			? line.bottom > head + 8 && line.top < (head + foot) / 2
			: line.top >= head + 8 && line.bottom <= foot - 24
		if (seen) return false
		// The start of the text is the start of the page, title and all
		if (reading && !pos) scroller.scrollTo({ top: 0, behavior })
		else {
			const down = reading ? 0 : (foot - head) * 0.3
			scroller.scrollBy({ top: line.top - head - down, behavior })
		}
		return true
	}
	// Heights out of view are estimates, so a long way may land short
	const again = () => go('auto')
	const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
	const gliding = go(calm ? 'auto' : 'smooth') && !calm
	if (gliding) scroller.addEventListener('scrollend', again, { once: true })
	return () => {
		scroller.removeEventListener('scrollend', again)
		// Scrolling to where it is now halts it
		if (gliding) {
			scroller.scrollTo({ top: scroller.scrollTop, behavior: 'instant' })
		}
	}
}
