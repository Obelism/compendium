import { Facet } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { safeUrl } from '../url'
import { anchorHeading } from './anchor'
import { headings } from './parser'

export type Page = { id: string; title: string; where: string }

export type Host = {
	onNavigate?: (href: string) => void
	searchPages?: (query: string) => Promise<Page[]>
}

// A getter, so new callbacks don't reconfigure the editor
export const host = Facet.define<() => Host, () => Host>({
	combine: (values) => values[0] ?? (() => ({})),
})

export const scrollToPos = (view: EditorView, pos: number) =>
	view.dispatch({
		effects: EditorView.scrollIntoView(pos, { y: 'start', yMargin: 16 }),
	})

function scrollToAnchor(view: EditorView, anchor: string) {
	const heading = anchorHeading(headings(view.state.sliceDoc()), anchor)
	if (heading) scrollToPos(view, heading.pos)
}

export function follow(view: EditorView, url: string) {
	const href = safeUrl(url)
	if (!href) return
	if (href.startsWith('#')) return scrollToAnchor(view, href)
	const { onNavigate } = view.state.facet(host)()
	if (!href.startsWith('/')) {
		window.open(href, '_blank', 'noopener,noreferrer')
	} else if (onNavigate) onNavigate(href)
	else window.location.assign(href)
}
