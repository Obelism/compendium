import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
	EditorState,
	StateField,
	type Extension,
	type Range,
} from '@codemirror/state'
import {
	Decoration,
	EditorView,
	ViewPlugin,
	type DecorationSet,
	type ViewUpdate,
} from '@codemirror/view'
import type { SyntaxNode, SyntaxNodeRef, Tree } from '@lezer/common'
import { safeUrl } from '../url'
import { taskMark } from './commands'
import {
	inLink,
	linkAttributes,
	linkHref,
	normalizeLabel,
	urlTarget,
} from './inline'
import { headingLevel, within } from './parser'
import { revealed, revealField } from './reveal'
import {
	Checkbox,
	CopyButton,
	Image,
	Marker,
	Rule,
	TableWidget,
} from './widgets'

type Scan = {
	// Top-level ones; quoted and listed tables stay as source
	tables: { from: number; to: number }[]
	refs: Map<string, string>
	refKey: string
}
// `deco` renders the tables that aren't revealed
type Blocks = Scan & { deco: DecorationSet }

const CONTAINERS = new Set([
	'Document',
	'Blockquote',
	'BulletList',
	'OrderedList',
	'ListItem',
])

function scan(state: EditorState, tree: Tree): Scan {
	const tables: Scan['tables'] = []
	const refs = new Map<string, string>()
	tree.iterate({
		enter: (node) => {
			if (node.name === 'Table') {
				if (node.node.parent?.name === 'Document')
					tables.push({
						from: state.doc.lineAt(node.from).from,
						to: state.doc.lineAt(node.to).to,
					})
				return false
			}
			if (node.name === 'LinkReference') {
				const label = node.node.getChild('LinkLabel')
				const url = node.node.getChild('URL')
				if (label && url) {
					const key = normalizeLabel(
						state.sliceDoc(label.from + 1, label.to - 1),
					)
					if (!refs.has(key))
						refs.set(key, urlTarget(state.sliceDoc(url.from, url.to)))
				}
				return false
			}
			return CONTAINERS.has(node.name)
		},
	})
	return { tables, refs, refKey: JSON.stringify([...refs]) }
}

function render(state: EditorState, found: Scan): Blocks {
	const { lines } = state.field(revealField)
	const deco = found.tables
		.filter(({ from, to }) => !revealed(lines, from, to))
		.map(({ from, to }) =>
			Decoration.replace({
				block: true,
				widget: new TableWidget(
					state.sliceDoc(from, to),
					found.refs,
					found.refKey,
					state.readOnly,
				),
			}).range(from, to),
		)
	return { ...found, deco: Decoration.set(deco) }
}

export const blockField = StateField.define<Blocks>({
	create: (state) => {
		const tree =
			ensureSyntaxTree(state, state.doc.length, 30) ?? syntaxTree(state)
		return render(state, scan(state, tree))
	},
	update(value, tr) {
		if (tr.docChanged || syntaxTree(tr.startState) !== syntaxTree(tr.state))
			return render(tr.state, scan(tr.state, syntaxTree(tr.state)))
		if (
			tr.startState.field(revealField).lines !==
				tr.state.field(revealField).lines ||
			tr.startState.readOnly !== tr.state.readOnly
		)
			return render(tr.state, value)
		return value
	},
	provide: (field) => EditorView.decorations.from(field, (value) => value.deco),
})

const hide = Decoration.replace({})
const mark = Decoration.mark({ class: 'cm-kb-mark' })
const STYLES: Record<string, Decoration> = {
	Emphasis: Decoration.mark({ class: 'cm-kb-em' }),
	StrongEmphasis: Decoration.mark({ class: 'cm-kb-strong' }),
	Strikethrough: Decoration.mark({ class: 'cm-kb-del' }),
	InlineCode: Decoration.mark({ class: 'cm-kb-inline-code' }),
}
const INLINE_MARKS = new Set(['EmphasisMark', 'StrikethroughMark', 'CodeMark'])

export function buildInline(
	state: EditorState,
	ranges: readonly { from: number; to: number }[],
) {
	const { doc } = state
	const { lines } = state.field(revealField)
	const { tables, refs } = state.field(blockField)
	const out: Range<Decoration>[] = []
	const classes = new Map<number, Set<string>>()
	const attributes = new Map<number, Record<string, string>>()
	const seen = new Set<string>()

	const active = (from: number, to = from) => revealed(lines, from, to)
	const line = (from: number, ...names: string[]) => {
		let set = classes.get(from)
		if (!set) classes.set(from, (set = new Set()))
		for (const name of names) set.add(name)
	}
	const eachLine = (
		from: number,
		to: number,
		run: (line: { from: number; to: number; text: string }) => void,
	) => {
		for (let pos = from; pos <= to;) {
			const at = doc.lineAt(pos)
			run(at)
			pos = at.to + 1
		}
	}
	const add = (deco: Decoration, from: number, to: number) => {
		if (to > from) out.push(deco.range(from, to))
	}
	// Syntax: gone on inactive lines, muted on active ones
	const syntax = (from: number, to: number) => {
		if (to <= from || doc.lineAt(from).to < to) return
		add(active(from) ? mark : hide, from, to)
	}
	const spaceAfter = (pos: number) =>
		/[ \t]/.test(doc.sliceString(pos, pos + 1)) ? pos + 1 : pos

	const slice = (from: number, to: number) => doc.sliceString(from, to)
	const link = (href: string, from: number, to: number) => {
		const url = safeUrl(href)
		if (!url) return
		const inactive = !active(from, to)
		add(
			Decoration.mark({
				tagName: inactive ? 'a' : 'span',
				class: 'cm-kb-link',
				attributes: inactive ? linkAttributes(url) : { 'data-href': url },
			}),
			from,
			to,
		)
	}

	const listDepth = (node: SyntaxNode | null) => {
		let depth = 0
		for (; node; node = node.parent) if (node.name === 'ListItem') depth++
		return Math.min(depth, 6)
	}
	// Sizes the room for an item's marker
	const markerClass = (item: SyntaxNode | null) => {
		const marker = item?.firstChild
		if (!item || !marker) return []
		if (taskMark(doc.lineAt(item.from)) !== null) return ['cm-kb-task-item']
		if (item.parent?.name !== 'OrderedList') return []
		return [`cm-kb-num-${Math.min(marker.to - marker.from, 5)}`]
	}

	const enter = (
		node: SyntaxNodeRef,
		visible: { from: number; to: number },
	) => {
		const { name, from, to } = node
		if (name === 'Table') {
			const table = tables.find((t) => from >= t.from && from <= t.to)
			if (table && !active(table.from, table.to)) return false
		}
		const key = `${name}:${from}:${to}`
		const first = !seen.has(key)
		seen.add(key)
		// Block nodes may reach far beyond the viewport
		const lo = Math.max(from, visible.from)
		const hi = Math.min(to, visible.to)

		const level = headingLevel(name)
		if (level) {
			const at = doc.lineAt(from).from
			line(at, 'cm-kb-heading', `cm-kb-h${level}`)
			attributes.set(at, { role: 'heading', 'aria-level': String(level) })
		} else if (name === 'HeaderMark' && first) {
			const parent = node.node.parent
			if (parent?.name.startsWith('Setext')) syntax(from, to)
			else if (from === parent?.from) {
				// A lone "#" stays visible
				if (to < parent.to) syntax(from, spaceAfter(to))
				else add(mark, from, to)
			} else {
				let start = from
				while (doc.sliceString(start - 1, start) === ' ') start--
				syntax(start, to)
			}
		} else if (name in STYLES) {
			if (first) add(STYLES[name] ?? mark, from, to)
		} else if (INLINE_MARKS.has(name)) {
			const parent = node.node.parent?.name
			if (first && parent && parent in STYLES) syntax(from, to)
		} else if (name === 'Escape') {
			if (first) syntax(from, from + 1)
		} else if (name === 'Blockquote') {
			eachLine(lo, hi, (at) => line(at.from, 'cm-kb-quote'))
		} else if (name === 'QuoteMark') {
			if (first) syntax(from, spaceAfter(to))
		} else if (name === 'FencedCode' || name === 'CodeBlock') {
			const start = doc.lineAt(from)
			const end = doc.lineAt(to)
			eachLine(lo, hi, (at) => line(at.from, 'cm-kb-code'))
			line(start.from, 'cm-kb-code', 'cm-kb-code-first')
			line(end.from, 'cm-kb-code', 'cm-kb-code-last')
			if (!first) return
			out.push(
				Decoration.widget({ widget: new CopyButton(), side: 1 }).range(
					start.to,
				),
			)
			if (name === 'CodeBlock') {
				eachLine(lo, hi, (at) => {
					// The four spaces or tab that make it code
					const indent = /^(?: {4}| {0,3}\t)/.exec(at.text)?.[0].length
					if (indent && !active(at.from)) add(hide, at.from, at.from + indent)
				})
				return false
			}
			const inside = active(start.from, end.to)
			for (const child of node.node.getChildren('CodeMark')) {
				const at = doc.lineAt(child.from)
				line(at.from, 'cm-kb-fence')
				const info = at.number === start.number
				const upto = info ? at.to : child.to
				add(inside ? mark : hide, child.from, upto)
			}
			return false
		} else if (name === 'HorizontalRule') {
			if (first && !active(from))
				add(Decoration.replace({ widget: new Rule() }), from, to)
		} else if (name === 'ListItem') {
			const depth = listDepth(node.node)
			const start = doc.lineAt(from)
			eachLine(lo, hi, (at) => {
				if (at.from <= start.from) return
				line(at.from, `cm-kb-li-${depth}`, 'cm-kb-li-more')
				if (active(at.from)) return
				const indent = at.text.length - at.text.replace(/^[ \t]+/, '').length
				const inside = syntaxTree(state).resolveInner(at.from + indent, 1)
				// A nested item sizes its own marker
				const owner = within(inside, 'ListItem')
				if (!owner || owner.from === node.from)
					line(at.from, ...markerClass(node.node))
				// Indent inside code, at any depth, is part of the code
				if (indent && !within(inside, 'FencedCode', 'CodeBlock'))
					add(hide, at.from, at.from + indent)
			})
		} else if (name === 'ListMark') {
			if (!first) return
			const at = doc.lineAt(from)
			line(at.from, 'cm-kb-li', `cm-kb-li-${listDepth(node.node)}`)
			if (active(from)) {
				add(mark, from, to)
				return
			}
			line(at.from, ...markerClass(node.node.parent))
			let start = from
			while (/[ \t]/.test(doc.sliceString(start - 1, start))) start--
			const box = taskMark(at)
			if (box !== null && box > from) {
				const checked = doc.sliceString(box, box + 1) !== ' '
				line(at.from, ...(checked ? ['cm-kb-done'] : []))
				add(
					Decoration.replace({
						widget: new Checkbox(
							checked,
							state.readOnly,
							doc.sliceString(box + 2, at.to).trim(),
						),
					}),
					start,
					spaceAfter(box + 2),
				)
			} else {
				const text = doc.sliceString(from, to)
				add(
					Decoration.replace({
						widget: new Marker(/\d/.test(text) ? text : ''),
					}),
					start,
					spaceAfter(to),
				)
			}
		} else if (name === 'TaskMarker') {
			if (first && active(from)) add(mark, from, to)
		} else if (name === 'Link' || name === 'Image') {
			if (!first) return
			const target = linkHref(node.node, slice, refs)
			// Brackets without a target are just text
			if (target?.href === undefined) return
			const { open, close, href } = target
			const oneLine = doc.lineAt(from).to >= to
			if (name === 'Image') {
				if (active(from, to) || !oneLine) return
				const alt = slice(open.to, close.from)
				const nested = inLink(node.node, slice, refs)
				add(
					Decoration.replace({ widget: new Image(alt, href, nested) }),
					from,
					to,
				)
				return false
			}
			// Marked as a whole, so an image that is all of the label is inside it
			const whole = oneLine && !active(from, to)
			link(href, whole ? from : open.to, whole ? to : close.from)
			if (oneLine) {
				syntax(open.from, open.to)
				syntax(close.from, to)
			}
		} else if (name === 'Autolink') {
			if (!first) return
			const url = node.node.getChild('URL')
			if (!url) return
			if (!inLink(node.node, slice, refs))
				link(urlTarget(slice(url.from, url.to)), url.from, url.to)
			syntax(from, url.from)
			syntax(url.to, to)
			return false
		} else if (name === 'URL') {
			const parent = node.node.parent?.name
			if (
				first &&
				parent !== 'Image' &&
				parent !== 'LinkReference' &&
				!inLink(node.node, slice, refs)
			)
				link(urlTarget(slice(from, to)), from, to)
		} else if (name === 'LinkReference') {
			eachLine(lo, hi, (at) => line(at.from, 'cm-kb-definition'))
		} else if (name === 'Table') {
			eachLine(lo, hi, (at) => line(at.from, 'cm-kb-table-source'))
		}
		return
	}

	const tree = syntaxTree(state)
	for (const visible of ranges) {
		eachLine(visible.from, visible.to, (at) => {
			if (!at.text.trim()) line(at.from, 'cm-kb-blank')
			if (active(at.from)) line(at.from, 'cm-kb-active')
			// Hidden, not stripped: the document keeps its CRLF
			if (at.text.endsWith('\r')) add(hide, at.to - 1, at.to)
		})
		tree.iterate({
			from: visible.from,
			to: visible.to,
			enter: (node) => enter(node, visible),
		})
	}
	for (const [from, names] of classes) {
		if (names.has('cm-kb-code')) names.delete('cm-kb-blank')
		out.push(
			Decoration.line({
				class: [...names].join(' '),
				attributes: attributes.get(from),
			}).range(from),
		)
	}
	return Decoration.set(out, true)
}

// The caret must not land between "\r" and "\n": text typed there splits them
function lineBreaks({ state, visibleRanges }: EditorView) {
	// A click past the end would be pushed on to the next line
	if (state.field(revealField).pointer) return Decoration.none
	const out: Range<Decoration>[] = []
	for (const { from, to } of visibleRanges) {
		for (let pos = from; pos <= to;) {
			const line = state.doc.lineAt(pos)
			if (line.text.endsWith('\r') && line.number < state.doc.lines)
				out.push(hide.range(line.to - 1, line.to + 1))
			pos = line.to + 1
		}
	}
	return Decoration.set(out)
}

// End and clicks aren't stopped by atomic ranges
const beforeBreak = EditorState.transactionFilter.of((tr) => {
	if (!tr.selection || tr.docChanged) return tr
	const { anchor, head } = tr.newSelection.main
	const snap = (pos: number) => {
		const line = tr.newDoc.lineAt(pos)
		return pos === line.to && line.text.endsWith('\r') ? pos - 1 : pos
	}
	if (snap(anchor) === anchor && snap(head) === head) return tr
	return [
		tr,
		{
			selection: { anchor: snap(anchor), head: snap(head) },
			sequential: true,
		},
	]
})

const inlinePlugin = ViewPlugin.fromClass(
	class {
		decorations: DecorationSet
		stale = false
		constructor(readonly view: EditorView) {
			this.decorations = buildInline(view.state, view.visibleRanges)
		}
		update(update: ViewUpdate) {
			const changed =
				update.docChanged ||
				update.viewportChanged ||
				syntaxTree(update.startState) !== syntaxTree(update.state) ||
				update.startState.field(revealField).lines !==
					update.state.field(revealField).lines ||
				update.startState.readOnly !== update.state.readOnly
			// Replacing the composed text's DOM would break the IME
			if (update.view.composing) {
				this.decorations = this.decorations.map(update.changes)
				this.stale ||= changed
			} else if (changed || this.stale) {
				this.stale = false
				this.decorations = buildInline(update.state, update.view.visibleRanges)
			}
		}
	},
	{
		decorations: (plugin) => plugin.decorations,
		provide: () => EditorView.atomicRanges.of(lineBreaks),
		eventHandlers: {
			compositionend() {
				setTimeout(() => this.stale && this.view.dispatch({}), 50)
			},
		},
	},
)

export const livePreview: Extension = [blockField, inlinePlugin, beforeBreak]
