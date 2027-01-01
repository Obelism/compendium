import {
	StateEffect,
	StateField,
	type Extension,
	type TransactionSpec,
} from '@codemirror/state'
import { EditorView, showTooltip } from '@codemirror/view'
import { host, type Page } from './host'
import { inCode } from './parser'
import { icon, listId, renderOptions, select, span } from './listbox'
import { holdFocus } from './reveal'
import { escapeLabel, linkMarkdown, webUrl } from './text'

// `label` is the selected text, which the link keeps
type PickerState = { from: number; to: number; label: string }

const setPicker = StateEffect.define<PickerState | null>()

export function openPicker(from: number, to: number, label: string) {
	return {
		effects: [setPicker.of({ from, to, label }), holdFocus.of(true)],
	} satisfies TransactionSpec
}

const closePicker = () => ({
	effects: [setPicker.of(null), holdFocus.of(false)],
})

function popup(view: EditorView) {
	const dom = document.createElement('div')
	dom.className = 'cm-kb-popup cm-kb-picker'
	const input = dom.appendChild(document.createElement('input'))
	const list = dom.appendChild(document.createElement('ul'))
	const status = dom.appendChild(span('cm-kb-status', 'Searching…'))
	status.setAttribute('role', 'status')
	list.id = listId()
	list.setAttribute('role', 'listbox')
	list.setAttribute('aria-label', 'Pages')
	input.type = 'text'
	input.placeholder = 'Search pages or paste a link'
	input.setAttribute('role', 'combobox')
	input.setAttribute('aria-label', 'Link to a page')
	input.setAttribute('aria-expanded', 'true')
	input.setAttribute('aria-controls', list.id)
	input.setAttribute('aria-autocomplete', 'list')

	let pages: (Page | { url: string })[] = []
	let selected = 0
	let sequence = 0
	let timer: ReturnType<typeof setTimeout>
	let closed = false

	const close = (focus: boolean) => {
		if (closed) return
		closed = true
		if (focus) view.focus()
		view.dispatch(closePicker())
	}
	const mark = () => {
		select(list, selected)
		if (pages.length)
			input.setAttribute('aria-activedescendant', `${list.id}-${selected}`)
		else input.removeAttribute('aria-activedescendant')
	}
	const choose = (index: number) => {
		const page = pages[index]
		const state = view.state.field(pickerField)
		if (!page || !state || closed || view.state.readOnly) return
		const url = 'url' in page ? page.url : `/d/${encodeURIComponent(page.id)}`
		const label = state.label || ('url' in page ? page.url : page.title)
		const insert = linkMarkdown(escapeLabel(label), url)
		closed = true
		view.focus()
		view.dispatch({
			changes: { from: state.from, to: state.to, insert },
			selection: { anchor: state.from + insert.length },
			effects: closePicker().effects,
			userEvent: 'input.complete',
			scrollIntoView: true,
		})
	}
	const show = (next: typeof pages, message: string) => {
		pages = next
		selected = 0
		renderOptions(
			list,
			pages.map((page) =>
				'url' in page
					? [icon('link'), span('cm-kb-option-label', `Link to ${page.url}`)]
					: [
							icon('document'),
							span('cm-kb-option-label', page.title),
							span('cm-kb-option-hint', page.where),
						],
			),
			selected,
			choose,
		)
		status.textContent = message
		mark()
	}
	const search = (delay: number) => {
		clearTimeout(timer)
		const query = input.value.trim()
		const run = ++sequence
		if (webUrl(query)) return show([{ url: query }], '')
		// Stale rows must not answer Enter
		show([], 'Searching…')
		timer = setTimeout(async () => {
			try {
				const found = await view.state.facet(host)().searchPages?.(query)
				if (run !== sequence || closed) return
				show(found ?? [], found?.length ? '' : 'No pages found')
			} catch {
				if (run === sequence && !closed) show([], 'Search failed')
			}
		}, delay)
	}

	input.oninput = () => search(150)
	input.onkeydown = (event) => {
		if (event.isComposing) return
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			const step = event.key === 'ArrowDown' ? 1 : -1
			selected = (selected + step + pages.length) % pages.length || 0
			mark()
		} else if (event.key === 'Enter' || (event.key === 'Tab' && pages.length)) {
			choose(selected)
		} else if (event.key === 'Escape') close(true)
		else return
		event.preventDefault()
		event.stopPropagation()
	}
	dom.addEventListener('focusout', (event) => {
		if (!dom.contains(event.relatedTarget as Node | null))
			setTimeout(() => {
				if (!dom.contains(document.activeElement)) close(false)
			})
	})

	return {
		dom,
		mount() {
			input.focus({ preventScroll: true })
			search(0)
		},
		destroy() {
			closed = true
			clearTimeout(timer)
		},
	}
}

const pickerField = StateField.define<PickerState | null>({
	create: () => null,
	update(value, tr) {
		if (tr.state.readOnly) return null
		for (const effect of tr.effects)
			if (effect.is(setPicker)) return effect.value
		if (!value || !tr.docChanged) return value
		return {
			...value,
			from: tr.changes.mapPos(value.from, 1),
			to: Math.max(
				tr.changes.mapPos(value.from, 1),
				tr.changes.mapPos(value.to, -1),
			),
		}
	},
	provide: (field) =>
		showTooltip.computeN([field], (state) => {
			const value = state.field(field)
			return [value && { pos: value.from, create: popup }]
		}),
})

// "[[" typed anywhere but in code
const trigger = EditorView.updateListener.of((update) => {
	const typed = update.transactions.some((tr) => tr.isUserEvent('input.type'))
	if (!typed || !update.state.facet(host)().searchPages) return
	const { head, empty } = update.state.selection.main
	if (!empty || update.state.sliceDoc(head - 2, head) !== '[[') return
	if (inCode(update.state, head)) return
	queueMicrotask(() => update.view.dispatch(openPicker(head - 2, head, '')))
})

export const picker: Extension = [pickerField, trigger]
