import { syntaxTree } from '@codemirror/language'
import { EditorView, WidgetType } from '@codemirror/view'
import { safeUrl } from '../url'
import { toggleTask } from './commands'
import { follow } from './host'
import { linkAttributes, renderInline, sources, urlTarget } from './inline'
import { span } from './listbox'
import { within } from './parser'
import { parseTable, type Cell } from './table'

export class Marker extends WidgetType {
	constructor(readonly text: string) {
		super()
	}
	eq(other: Marker) {
		return other.text === this.text
	}
	toDOM() {
		const el = span(
			this.text ? 'cm-kb-marker cm-kb-number' : 'cm-kb-marker cm-kb-bullet',
			this.text,
		)
		if (!this.text) el.setAttribute('aria-hidden', 'true')
		return el
	}
	ignoreEvent() {
		return false
	}
}

export class Checkbox extends WidgetType {
	constructor(
		readonly checked: boolean,
		readonly disabled: boolean,
		readonly label: string,
	) {
		super()
	}
	eq(other: Checkbox) {
		return (
			other.checked === this.checked &&
			other.disabled === this.disabled &&
			other.label === this.label
		)
	}
	toDOM(view: EditorView) {
		const wrap = span('cm-kb-marker cm-kb-task')
		const input = wrap.appendChild(document.createElement('input'))
		input.type = 'checkbox'
		input.checked = this.checked
		input.disabled = this.disabled
		input.setAttribute('aria-label', this.label || 'Task')
		// Keeps focus where it is, so the line isn't entered
		input.onmousedown = (event) => event.preventDefault()
		input.onchange = () => {
			const tr = toggleTask(view.state, view.posAtDOM(wrap))
			if (tr) view.dispatch(tr)
		}
		return wrap
	}
	// Keeps the focused checkbox across its own toggle
	updateDOM(dom: HTMLElement) {
		const input = dom.querySelector('input')
		if (!input) return false
		input.checked = this.checked
		input.disabled = this.disabled
		input.setAttribute('aria-label', this.label || 'Task')
		return true
	}
}

export class Rule extends WidgetType {
	eq() {
		return true
	}
	toDOM() {
		const el = span('cm-kb-rule')
		el.setAttribute('role', 'separator')
		return el
	}
	ignoreEvent() {
		return false
	}
}

export class Image extends WidgetType {
	constructor(
		readonly alt: string,
		readonly url: string,
		// Inside a link, which is what a click opens
		readonly nested: boolean,
	) {
		super()
	}
	eq(other: Image) {
		return (
			other.alt === this.alt &&
			other.url === this.url &&
			other.nested === this.nested
		)
	}
	// Never loaded: that would tell the host the document was read
	toDOM() {
		const href = this.nested ? '' : safeUrl(urlTarget(this.url))
		const text = `Image: ${this.alt || this.url}`
		if (!href) return span('', text)
		const el = document.createElement('a')
		el.className = 'cm-kb-link'
		el.textContent = text
		for (const [name, value] of Object.entries(linkAttributes(href)))
			el.setAttribute(name, value)
		return el
	}
	ignoreEvent() {
		return false
	}
}

const codeParts = (view: EditorView, pos: number) =>
	within(
		syntaxTree(view.state).resolveInner(pos, 1),
		'FencedCode',
		'CodeBlock',
	)?.getChildren('CodeText') ?? []

const codeAt = (view: EditorView, pos: number) =>
	codeParts(view, pos)
		.map((part) => view.state.sliceDoc(part.from, part.to))
		.join('')
		.replaceAll('\r', '')
		.replace(/\n$/, '')

export class CopyButton extends WidgetType {
	eq() {
		return true
	}
	toDOM(view: EditorView) {
		const wrap = span('cm-kb-copy')
		wrap.contentEditable = 'false'
		const status = wrap.appendChild(span('cm-kb-copy-status'))
		status.setAttribute('role', 'status')
		const button = wrap.appendChild(document.createElement('button'))
		button.type = 'button'
		button.textContent = 'Copy'
		button.setAttribute('aria-label', 'Copy code')
		button.onmousedown = (event) => event.preventDefault()
		let timer: ReturnType<typeof setTimeout>
		button.onclick = async () => {
			const pos = view.posAtDOM(wrap)
			try {
				await navigator.clipboard.writeText(codeAt(view, pos))
				status.textContent = 'Copied'
			} catch {
				// No clipboard over plain http: select it for a manual copy
				const parts = codeParts(view, pos)
				const first = parts[0]
				const last = parts.at(-1)
				if (first && last) {
					view.focus()
					view.dispatch({ selection: { anchor: first.from, head: last.to } })
				}
				status.textContent = 'Selected, press Ctrl+C or ⌘C'
			}
			clearTimeout(timer)
			timer = setTimeout(() => (status.textContent = ''), 3000)
		}
		return wrap
	}
}

// The source offset under the pointer within a rendered cell
function offsetAt(event: MouseEvent, cell: Cell) {
	const doc = document as Document & {
		caretPositionFromPoint?: (
			x: number,
			y: number,
		) => { offsetNode: Node; offset: number } | null
	}
	const position = doc.caretPositionFromPoint?.(event.clientX, event.clientY)
	const range = position
		? null
		: doc.caretRangeFromPoint?.(event.clientX, event.clientY)
	const node = position?.offsetNode ?? range?.startContainer
	const start = node && sources.get(node)
	if (start === undefined) return cell.text.length
	return Math.min(
		start + (position?.offset ?? range?.startOffset ?? 0),
		cell.text.length,
	)
}

export class TableWidget extends WidgetType {
	constructor(
		readonly source: string,
		readonly refs: Map<string, string>,
		readonly refKey: string,
		readonly readOnly: boolean,
	) {
		super()
	}
	eq(other: TableWidget) {
		return (
			other.source === this.source &&
			other.refKey === this.refKey &&
			other.readOnly === this.readOnly
		)
	}
	get estimatedHeight() {
		return (this.source.split('\n').length - 1) * 43 + 18
	}
	toDOM(view: EditorView) {
		const { header, align, rows } = parseTable(this.source)
		const wrap = document.createElement('div')
		wrap.className = 'cm-kb-table'
		const scroll = wrap.appendChild(document.createElement('div'))
		scroll.className = 'cm-kb-table-scroll'
		const table = scroll.appendChild(document.createElement('table'))
		// Explicit roles survive the stacked phone layout
		table.setAttribute('role', 'table')
		const row = (cells: Cell[], section: HTMLElement, tag: 'th' | 'td') => {
			const tr = section.appendChild(document.createElement('tr'))
			tr.setAttribute('role', 'row')
			cells.forEach((cell, i) => {
				const el = tr.appendChild(document.createElement(tag))
				el.setAttribute('role', tag === 'th' ? 'columnheader' : 'cell')
				if (align[i]) el.style.textAlign = align[i]
				renderInline(el, cell.text, this.refs)
				const name = header[i]
				// Stacked cards have no header row to say which column this is
				if (tag === 'td' && i > 0 && header.length > 2 && cell.text && name) {
					const label = span('cm-kb-cell-label')
					renderInline(label, name.text, this.refs)
					label.textContent = label.textContent.trim()
					if (label.textContent) el.prepend(label)
				}
				el.onclick = (event) => {
					const link = (event.target as Element).closest<HTMLElement>(
						'[data-href]',
					)
					if (link) {
						event.preventDefault()
						follow(view, link.dataset.href ?? '')
						return
					}
					if (this.readOnly || !getSelection()?.isCollapsed) return
					const anchor = view.posAtDOM(wrap) + cell.from + offsetAt(event, cell)
					view.focus()
					view.dispatch({ selection: { anchor }, scrollIntoView: true })
				}
			})
		}
		const head = table.appendChild(document.createElement('thead'))
		head.setAttribute('role', 'rowgroup')
		row(header, head, 'th')
		const body = table.appendChild(document.createElement('tbody'))
		body.setAttribute('role', 'rowgroup')
		for (const cells of rows) row(cells, body, 'td')
		return wrap
	}
}
