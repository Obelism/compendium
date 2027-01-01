import {
	defaultKeymap,
	history,
	historyKeymap,
	insertNewlineKeepIndent,
} from '@codemirror/commands'
import {
	deleteMarkupBackward,
	insertNewlineContinueMarkupCommand,
} from '@codemirror/lang-markdown'
import { search, searchKeymap } from '@codemirror/search'
import {
	EditorSelection,
	EditorState,
	Prec,
	type Extension,
} from '@codemirror/state'
import { EditorView, keymap, tooltips, type KeyBinding } from '@codemirror/view'
import {
	indentItem,
	nextCell,
	outdentItem,
	previousCell,
	toggleBold,
	toggleItalic,
} from './commands'
import { carets } from './carets'
import { blockField, livePreview } from './decorations'
import { follow, host } from './host'
import { markdownSupport } from './parser'
import { openPicker, picker } from './picker'
import { reveal } from './reveal'
import { slash } from './slash'
import { linkMarkdown, webUrl } from './text'
import { toolbarSpace } from './touch'

export function link(view: EditorView) {
	const { from, to } = view.state.selection.main
	if (view.state.readOnly) return false
	const selected = view.state.sliceDoc(from, to)
	if (view.state.facet(host)().searchPages)
		view.dispatch(openPicker(from, to, selected))
	else
		view.dispatch({
			changes: { from, to, insert: `[${selected}]()` },
			selection: { anchor: from + selected.length + 3 },
			userEvent: 'input.format',
		})
	return true
}

// Enters a rendered table that vertical motion would jump over
function vertical(forward: boolean, extend: boolean) {
	return (view: EditorView) => {
		const { main } = view.state.selection
		const { tables } = view.state.field(blockField)
		if (!tables.length) return false
		const { doc } = view.state
		const here = doc.lineAt(main.head)
		const table = tables.find((t) =>
			forward ? t.from === here.to + 1 : t.to === here.from - 1,
		)
		if (!table) return false
		// Not from the middle of a wrapped line
		const moved = view.moveVertically(main, forward)
		if (
			moved.head >= here.from &&
			moved.head <= here.to &&
			moved.head !== main.head
		) {
			const edge = forward ? here.to : here.from
			if (moved.head !== edge) return false
		}
		const line = doc.lineAt(forward ? table.from : table.to)
		const head = Math.min(line.from + (main.head - here.from), line.to)
		view.dispatch({
			selection: extend
				? EditorSelection.range(main.anchor, head)
				: EditorSelection.cursor(head),
			scrollIntoView: true,
			userEvent: 'select',
		})
		return true
	}
}

const followAtCursor = (view: EditorView) => {
	const { head } = view.state.selection.main
	const links = view.contentDOM.querySelectorAll<HTMLElement>('[data-href]')
	for (const el of links) {
		const from = view.posAtDOM(el)
		if (head >= from && head <= from + (el.textContent?.length ?? 0)) {
			follow(view, el.dataset.href ?? '')
			return true
		}
	}
	return false
}

const linkAt = (event: MouseEvent) =>
	(event.target as Element).closest?.<HTMLElement>('.cm-line [data-href]')

const follows = (event: MouseEvent, el: HTMLElement) =>
	event.button === 0 &&
	(event.metaKey || event.ctrlKey || (el.tagName === 'A' && !event.shiftKey))

const links = EditorView.domEventHandlers({
	mousedown(event) {
		const el = linkAt(event)
		if (!el || !follows(event, el)) return false
		event.preventDefault()
		return true
	},
	click(event, view) {
		const el = linkAt(event)
		if (!el || !follows(event, el)) return false
		event.preventDefault()
		follow(view, el.dataset.href ?? '')
		return true
	},
})

const paste = EditorView.domEventHandlers({
	paste(event, view) {
		const url = event.clipboardData?.getData('text/plain').trim() ?? ''
		const { from, to } = view.state.selection.main
		const label = view.state.sliceDoc(from, to)
		if (view.state.readOnly || !label || label.includes('\n') || !webUrl(url))
			return false
		// A URL pasted over a URL replaces it
		if (webUrl(label)) return false
		event.preventDefault()
		const insert = linkMarkdown(label, url)
		view.dispatch({
			changes: { from, to, insert },
			selection: { anchor: from + insert.length },
			userEvent: 'input.paste',
		})
		return true
	},
})

const command = (key: string, run: KeyBinding['run']) => ({
	key,
	run,
	preventDefault: true,
})

// Everything that isn't per component: tests build states from this too
export const editorExtensions: Extension = [
	EditorState.lineSeparator.of('\n'),
	markdownSupport(),
	history(),
	reveal,
	livePreview,
	carets,
	slash,
	picker,
	links,
	paste,
	// Windows line breaks stay out of documents without them
	EditorView.clipboardInputFilter.of((text) => text.replace(/\r\n?/g, '\n')),
	search({ top: true }),
	EditorState.phrases.of({
		next: 'Next',
		previous: 'Previous',
		all: 'All',
		'match case': 'Match case',
		regexp: 'Regexp',
		'by word': 'By word',
		replace: 'Replace',
		'replace all': 'Replace all',
		close: 'Close',
	}),
	// Keeps the caret and popups clear of the page head, keyboard and toolbar
	EditorView.scrollMargins.of(() => ({
		top:
			document.querySelector('.page-head')?.getBoundingClientRect().bottom ?? 0,
		bottom: toolbarSpace(),
	})),
	tooltips({
		tooltipSpace: () => {
			const viewport = window.visualViewport
			const top = viewport?.offsetTop ?? 0
			const height = viewport?.height ?? window.innerHeight
			return {
				top,
				left: 0,
				right: document.documentElement.clientWidth,
				bottom: top + height - toolbarSpace(),
			}
		},
	}),
	EditorView.lineWrapping,
	Prec.high(
		keymap.of([
			{ key: 'Mod-b', run: toggleBold, preventDefault: true },
			{ key: 'Mod-i', run: toggleItalic, preventDefault: true },
			{
				key: 'Mod-k',
				// Without a selection the app's search gets it
				run: (view) => !view.state.selection.main.empty && link(view),
			},
			command('Mod-Enter', followAtCursor),
			{
				key: 'Enter',
				run: insertNewlineContinueMarkupCommand({ nonTightLists: false }),
			},
			// The default newline trims whitespace, a line's "\r" with it
			{
				key: 'Enter',
				run: insertNewlineKeepIndent,
				shift: insertNewlineKeepIndent,
			},
			{ key: 'Backspace', run: deleteMarkupBackward },
			{ key: 'Tab', run: nextCell },
			{ key: 'Tab', run: indentItem },
			{ key: 'Shift-Tab', run: previousCell },
			{ key: 'Shift-Tab', run: outdentItem },
			{ key: 'ArrowDown', run: vertical(true, false) },
			{ key: 'ArrowUp', run: vertical(false, false) },
			{ key: 'Shift-ArrowDown', run: vertical(true, true) },
			{ key: 'Shift-ArrowUp', run: vertical(false, true) },
		]),
	),
	keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
]
