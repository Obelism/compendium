import { searchPanelOpen } from '@codemirror/search'
import {
	StateEffect,
	StateField,
	type EditorState,
	type Extension,
} from '@codemirror/state'
import { EditorView, ViewPlugin } from '@codemirror/view'

export const setFocused = StateEffect.define<boolean>()
const setPointer = StateEffect.define<boolean>()
export const holdFocus = StateEffect.define<boolean>()

type Range = { from: number; to: number }
type Reveal = {
	focused: boolean
	pointer: boolean
	held: boolean
	// Whole lines whose Markdown is shown
	lines: Range[]
}

function touched(state: EditorState): Range[] {
	const out: Range[] = []
	for (const range of state.selection.ranges) {
		out.push({
			from: state.doc.lineAt(range.from).from,
			to: state.doc.lineAt(range.to).to,
		})
	}
	return out
}

export const revealField = StateField.define<Reveal>({
	create: () => ({ focused: false, pointer: false, held: false, lines: [] }),
	update(value, tr) {
		let { focused, pointer, held } = value
		for (const effect of tr.effects) {
			if (effect.is(setFocused)) focused = effect.value
			if (effect.is(setPointer)) pointer = effect.value
			if (effect.is(holdFocus)) held = effect.value
		}
		if (tr.state.readOnly) held = false
		let lines: Range[]
		if (tr.state.readOnly) lines = []
		else if (pointer && !tr.docChanged) lines = value.lines
		else if (focused || held || searchPanelOpen(tr.state))
			lines = touched(tr.state)
		else lines = []
		const same =
			lines.length === value.lines.length &&
			lines.every(
				(r, i) =>
					r.from === value.lines[i]?.from && r.to === value.lines[i]?.to,
			)
		if (
			same &&
			focused === value.focused &&
			pointer === value.pointer &&
			held === value.held
		)
			return value
		return { focused, pointer, held, lines: same ? value.lines : lines }
	},
})

export const revealed = (lines: Range[], from: number, to = from) =>
	lines.some((range) => from <= range.to && to >= range.from)

export const reveal: Extension = [
	revealField,
	EditorView.focusChangeEffect.of((_, focusing) => setFocused.of(focusing)),
	// Marks appearing under a held pointer would move the text being selected
	ViewPlugin.fromClass(
		class {
			release: () => void
			constructor(readonly view: EditorView) {
				this.release = () => {
					if (view.state.field(revealField).pointer)
						view.dispatch({ effects: setPointer.of(false) })
				}
				for (const name of ['mouseup', 'dragend', 'contextmenu'])
					window.addEventListener(name, this.release)
			}
			destroy() {
				for (const name of ['mouseup', 'dragend', 'contextmenu'])
					window.removeEventListener(name, this.release)
			}
		},
		{
			eventHandlers: {
				mousedown(event) {
					if (event.button === 0)
						this.view.dispatch({ effects: setPointer.of(true) })
				},
			},
		},
	),
]
