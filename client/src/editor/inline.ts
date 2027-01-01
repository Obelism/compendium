import type { SyntaxNode } from '@lezer/common'
import { safeUrl } from '../url'
import { parser } from './parser'

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: '\u00a0',
}

function entity(text: string) {
	const name = text.slice(1, -1)
	if (name.startsWith('#')) {
		const code = Number(`0${name.slice(1)}`.replace(/^0(?=\d)/, ''))
		return code <= 0x10ffff ? String.fromCodePoint(code) : text
	}
	return ENTITIES[name] ?? text
}

export function urlTarget(raw: string) {
	const url = raw.replace(/^<|>$/g, '').replace(/\\([!-/:-@[-`{-~])/g, '$1')
	if (/^www\./i.test(url)) return `https://${url}`
	if (/^[^\s:/@]+@[^\s/@]+$/.test(url)) return `mailto:${url}`
	return url
}

export function linkAttributes(url: string): Record<string, string> {
	return {
		href: url,
		'data-href': url,
		...(!/^[/#]/.test(url) && {
			target: '_blank',
			rel: 'noopener noreferrer',
		}),
	}
}

// Of a Link or Image. Only what follows the "]" is its target: a URL inside
// the label is just text
export function linkHref(
	node: SyntaxNode,
	slice: (from: number, to: number) => string,
	refs: Map<string, string>,
) {
	const [open, close] = node.getChildren('LinkMark')
	if (!open || !close) return null
	const url = node.getChildren('URL').find((child) => child.from >= close.to)
	const label = node.getChild('LinkLabel')
	const href = url
		? urlTarget(slice(url.from, url.to))
		: refs.get(
				normalizeLabel(
					label && label.to - label.from > 2
						? slice(label.from + 1, label.to - 1)
						: slice(open.to, close.from),
				),
			)
	return { open, close, href }
}

export function inLink(
	node: SyntaxNode,
	slice: (from: number, to: number) => string,
	refs: Map<string, string>,
) {
	for (let parent = node.parent; parent; parent = parent.parent) {
		if (parent.name === 'Link' && linkHref(parent, slice, refs)?.href)
			return true
	}
	return false
}

// Source offsets of rendered text, for placing the caret on a click
export const sources = new WeakMap<Node, number>()

const TAGS: Record<string, string> = {
	Emphasis: 'em',
	StrongEmphasis: 'strong',
	Strikethrough: 'del',
	InlineCode: 'code',
}
const HIDDEN = new Set([
	'EmphasisMark',
	'StrikethroughMark',
	'CodeMark',
	'LinkMark',
	'LinkTitle',
	'LinkLabel',
])

// Renders one line of inline Markdown into `into`, with DOM calls only
export function renderInline(
	into: HTMLElement,
	source: string,
	refs: Map<string, string>,
) {
	// The prefix keeps "1. x" or "# x" in a cell from parsing as a block
	const doc = `x ${source}`
	const text = (parent: Node, from: number, to: number) => {
		const start = Math.max(from, 2)
		if (to <= start) return
		const node = document.createTextNode(
			doc.slice(start, to).replaceAll('\\|', '|'),
		)
		sources.set(node, start - 2)
		parent.appendChild(node)
	}
	// A link can't hold another, so one inside a label is only its text
	const link = (parent: Element | Node, href: string) => {
		const url = safeUrl(href)
		const nested = parent instanceof Element && parent.closest('a')
		const a = document.createElement(url && !nested ? 'a' : 'span')
		if (url && !nested) {
			a.className = 'cm-kb-link'
			for (const [name, value] of Object.entries(linkAttributes(url)))
				a.setAttribute(name, value)
		}
		return parent.appendChild(a)
	}
	const walk = (node: SyntaxNode, parent: Node, from: number, to: number) => {
		let at = from
		for (let child = node.firstChild; child; child = child.nextSibling) {
			if (child.to <= from || child.from >= to) continue
			text(parent, at, child.from)
			render(child, parent)
			at = child.to
		}
		text(parent, at, to)
	}
	const render = (node: SyntaxNode, parent: Node) => {
		const { name, from, to } = node
		const slice = doc.slice(from, to)
		if (HIDDEN.has(name)) return
		const tag = TAGS[name]
		if (tag) {
			const el = parent.appendChild(document.createElement(tag))
			walk(node, el, from, to)
		} else if (name === 'Link' || name === 'Image') {
			const target = linkHref(node, (a, b) => doc.slice(a, b), refs)
			if (target?.href === undefined) return text(parent, from, to)
			const { open, close, href } = target
			const a = link(parent, href)
			if (name === 'Image') {
				a.textContent = `Image: ${doc.slice(open.to, close.from) || href}`
			} else walk(node, a, open.to, close.from)
		} else if (name === 'Autolink' || name === 'URL') {
			const inner = name === 'URL' ? node : node.getChild('URL')
			if (!inner) return text(parent, from, to)
			const a = link(parent, urlTarget(doc.slice(inner.from, inner.to)))
			text(a, inner.from, inner.to)
		} else if (name === 'Escape') text(parent, from + 1, to)
		else if (name === 'Entity') {
			parent.appendChild(document.createTextNode(entity(slice)))
		} else text(parent, from, to)
	}
	const top = parser.parse(doc).topNode.firstChild
	if (top) walk(top, into, 2, doc.length)
	else text(into, 2, doc.length)
}

export const normalizeLabel = (label: string) =>
	label.trim().replace(/\s+/g, ' ').toLowerCase()
