import {
	Prec,
	StateEffect,
	StateField,
	type EditorState,
	type Extension,
} from '@codemirror/state'
import { EditorView, keymap, showTooltip, type Tooltip } from '@codemirror/view'
import { insertBlock } from './commands'
import { icon, listId, renderOptions, span } from './listbox'
import { inCode } from './parser'
import { openPicker } from './picker'
import { revealField } from './reveal'
import { filterSlash, type SlashItem } from './slash-items'

type Slash = { from: number; query: string; index: number; id: string }

const ICON = {
	heading: 'pen',
	list: 'list',
	checklist: 'checklist',
	table: 'collection',
	page: 'link',
	code: 'code',
} as const

// Opens at the "/" at a position, or closes
const openSlashEffect = StateEffect.define<number | null>()
const moveSlash = StateEffect.define<number>()

function run(view: EditorView, index: number) {
	const slash = view.state.field(slashField)
	const item = slash && filterSlash(slash.query)[index]
	if (!slash || !item || view.state.readOnly) return false
	const to = slash.from + 1 + slash.query.length
	view.dispatch({ effects: openSlashEffect.of(null) })
	view.focus()
	apply(view, slash.from, to, item)
	return true
}

function apply(view: EditorView, from: number, to: number, item: SlashItem) {
	if (item.id === 'page')
		view.dispatch(
			{
				changes: { from, to, insert: '[[' },
				selection: { anchor: from + 2 },
				userEvent: 'input.complete',
			},
			openPicker(from, from + 2, ''),
		)
	else view.dispatch(insertBlock(view.state, from, to, item.id))
}

function menu(view: EditorView): ReturnType<Tooltip['create']> {
	const dom = document.createElement('div')
	dom.className = 'cm-kb-popup'
	const list = dom.appendChild(document.createElement('ul'))
	list.setAttribute('role', 'listbox')
	list.setAttribute('aria-label', 'Insert')
	const render = (state: EditorState) => {
		const slash = state.field(slashField)
		if (!slash) return
		list.id = slash.id
		renderOptions(
			list,
			filterSlash(slash.query).map((item) => [
				icon(ICON[item.id]),
				span('cm-kb-option-label', item.label),
				span('cm-kb-option-hint', item.hint),
			]),
			slash.index,
			(index) => run(view, index),
		)
	}
	render(view.state)
	return {
		dom,
		update: (update) => {
			if (
				update.startState.field(slashField) !== update.state.field(slashField)
			)
				render(update.state)
		},
	}
}

const slashField = StateField.define<Slash | null>({
	create: () => null,
	update(value, tr) {
		let next = value
		const head = tr.state.selection.main.head
		if (next && tr.docChanged)
			next = { ...next, from: tr.changes.mapPos(next.from, -1) }
		if (!next && tr.docChanged && tr.isUserEvent('input.type')) {
			const line = tr.state.doc.lineAt(head)
			const before = line.text.slice(0, head - line.from)
			if (/^[ \t]*\/$/.test(before) && !inCode(tr.state, head))
				next = { from: head - 1, query: '', index: 0, id: listId() }
		}
		for (const effect of tr.effects) {
			if (effect.is(openSlashEffect))
				next =
					effect.value === null
						? null
						: { from: effect.value, query: '', index: 0, id: listId() }
			if (effect.is(moveSlash) && next) next = { ...next, index: effect.value }
		}
		if (tr.state.readOnly) return null
		if (!next || (!tr.docChanged && !tr.selection)) return next
		const { from } = next
		if (
			head <= from ||
			tr.state.sliceDoc(from, from + 1) !== '/' ||
			tr.state.doc.lineAt(head).from !== tr.state.doc.lineAt(from).from
		)
			return null
		const query = tr.state.sliceDoc(from + 1, head)
		if (query.length > 20) return null
		return query === next.query ? next : { ...next, query, index: 0 }
	},
})

const open = (state: EditorState) => {
	const slash = state.field(slashField)
	return slash &&
		state.field(revealField).focused &&
		!state.readOnly &&
		filterSlash(slash.query).length
		? slash
		: null
}

function move(step: number) {
	return (view: EditorView) => {
		const slash = open(view.state)
		if (!slash) return false
		const count = filterSlash(slash.query).length
		view.dispatch({
			effects: moveSlash.of((slash.index + step + count) % count),
		})
		return true
	}
}

const accept = (view: EditorView) => {
	const slash = open(view.state)
	return slash ? run(view, slash.index) : false
}

// For the toolbar: starts a line first when there is text before the caret
export function openSlash(view: EditorView) {
	if (view.state.readOnly) return
	const { from, to } = view.state.selection.main
	const line = view.state.doc.lineAt(from)
	const insert = view.state.sliceDoc(line.from, from).trim() ? '\n/' : '/'
	view.focus()
	view.dispatch({
		changes: { from, to, insert },
		selection: { anchor: from + insert.length },
		effects: openSlashEffect.of(from + insert.length - 1),
		scrollIntoView: true,
		userEvent: 'input',
	})
}

export const slash: Extension = [
	slashField,
	showTooltip.computeN([slashField, revealField], (state) => {
		const value = open(state)
		return [value && { pos: value.from, create: menu }]
	}),
	EditorView.contentAttributes.compute(
		[slashField, revealField],
		(state): Record<string, string> => {
			const value = open(state)
			if (!value) return {}
			return {
				'aria-controls': value.id,
				'aria-activedescendant': `${value.id}-${value.index}`,
			}
		},
	),
	Prec.highest(
		keymap.of([
			{ key: 'ArrowDown', run: move(1) },
			{ key: 'ArrowUp', run: move(-1) },
			{ key: 'Enter', run: accept },
			{ key: 'Tab', run: accept },
			{
				key: 'Escape',
				run: (view) => {
					if (!open(view.state)) return false
					view.dispatch({ effects: openSlashEffect.of(null) })
					return true
				},
			},
		]),
	),
]
