import { undo } from '@codemirror/commands'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { Compartment, EditorState, Transaction } from '@codemirror/state'
import { EditorView, placeholder as placeholderText } from '@codemirror/view'
import {
	useEffect,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	useState,
	type Ref,
} from 'react'
import type { Pos, Where } from '../../../src/app/live-types'
import { place } from '../live/place'
import {
	external,
	reveal,
	setCarets,
	whereIn,
	type RemoteCaret,
} from './carets'
import { host, scrollToPos, type Host } from './host'
import { headingsIn, type Heading } from './parser'
import { revealField, setFocused } from './reveal'
import { editorExtensions } from './setup'
import { minimalChanges } from './text'
import './editor.css'

export { headings, type Heading } from './parser'
export { type Page } from './host'
export { EditorToolbar } from './Toolbar'

export type EditorHandle = {
	focus(): void
	blur(): void
	// An index into getHeadings(), or a heading itself
	scrollToHeading(heading: number | Pick<Heading, 'pos'>): void
	getHeadings(): Heading[]
	undo(): void
	// Calls back with whether the editor, or its page picker, has focus
	subscribe(listener: () => void): () => void
	isFocused(): boolean
	readonly view: EditorView | null
	readonly carets: CaretPort
}

export type CaretPort = {
	read(): Where | null
	show(carets: RemoteCaret[]): void
	offset(pos: Pos): number
	// Returns how to call off a scroll still under way
	reveal(at: number, reading: boolean): () => void
	// acted: by the person here, not a change from outside
	watch(listener: (acted: boolean) => void): () => void
}

export type MarkdownEditorProps = Host & {
	value: string
	onChange?: (value: string) => void
	readOnly?: boolean
	placeholder?: string
	ariaLabel?: string
	// Defaults to <meta name="csp-nonce">
	nonce?: string
	onFocusChange?: (focused: boolean) => void
	ref?: Ref<EditorHandle>
}

const pageNonce = () =>
	document.querySelector<HTMLMetaElement>('meta[name="csp-nonce"]')?.content

const hasFocus = (state: EditorState) => {
	const { focused, held } = state.field(revealField)
	return focused || held
}

export function MarkdownEditor(props: MarkdownEditorProps) {
	const {
		value,
		readOnly = false,
		placeholder = 'Write in Markdown, or type / for a table, list or link',
		ariaLabel = 'Page body (Markdown)',
		nonce,
		ref,
	} = props
	const mount = useRef<HTMLDivElement>(null)
	const [watchers] = useState(() => new Set<(acted: boolean) => void>())
	const view = useRef<EditorView>(null)
	const latest = useRef(props)
	latest.current = props
	// Values handed to onChange that may still come back as `value`
	const emitted = useRef<string[]>([])
	const [listeners] = useState(() => new Set<() => void>())
	const [options] = useState(() => new Compartment())

	const configure = () => [
		EditorState.readOnly.of(readOnly),
		EditorView.editable.of(!readOnly),
		placeholderText(placeholder),
		EditorView.contentAttributes.of({
			'aria-label': ariaLabel,
			'aria-multiline': 'true',
			spellcheck: 'true',
			autocapitalize: 'sentences',
			autocorrect: 'on',
			...(readOnly && { tabindex: '0', 'aria-readonly': 'true' }),
		}),
	]

	useLayoutEffect(() => {
		const csp = nonce ?? pageNonce()
		const parent = mount.current
		if (!parent) return
		const editor = new EditorView({
			parent,
			state: EditorState.create({
				doc: latest.current.value,
				extensions: [
					editorExtensions,
					host.of(() => latest.current),
					options.of(configure()),
					csp ? EditorView.cspNonce.of(csp) : [],
					EditorView.updateListener.of((update) => {
						const acted = update.focusChanged
							? update.view.hasFocus
							: !update.transactions.some((tr) => tr.annotation(external)) &&
								(update.selectionSet || update.docChanged)
						for (const watcher of watchers) watcher(acted)
						if (
							update.docChanged &&
							!update.transactions.every((tr) => tr.annotation(external))
						) {
							const text = update.state.sliceDoc()
							emitted.current.push(text)
							if (emitted.current.length > 50) emitted.current.shift()
							latest.current.onChange?.(text)
						}
						const focused = hasFocus(update.state)
						if (focused !== hasFocus(update.startState)) {
							latest.current.onFocusChange?.(focused)
							for (const listener of listeners) listener()
						}
					}),
				],
			}),
		})
		view.current = editor
		return () => {
			editor.destroy()
			view.current = null
		}
		// Later prop changes are applied by the effects below
	}, [])

	useEffect(() => {
		view.current?.dispatch({ effects: options.reconfigure(configure()) })
		if (readOnly) view.current?.dispatch({ effects: setFocused.of(false) })
	}, [readOnly, placeholder, ariaLabel])

	useEffect(() => {
		const editor = view.current
		if (!editor) return
		// An echo of typing, possibly behind what was typed since
		const echo = emitted.current.indexOf(value)
		if (echo >= 0) {
			emitted.current.splice(0, echo + 1)
			return
		}
		const changes = minimalChanges(editor.state.sliceDoc(), value)
		if (!changes.length) return
		emitted.current = []
		editor.dispatch({
			changes,
			annotations: [external.of(true), Transaction.addToHistory.of(false)],
		})
	}, [value])

	useImperativeHandle(ref, (): EditorHandle => {
		const all = () => {
			const state = view.current?.state
			return state
				? headingsIn(
						ensureSyntaxTree(state, state.doc.length, 200) ?? syntaxTree(state),
						(from, to) => state.sliceDoc(from, to),
					)
				: []
		}
		const carets: CaretPort = {
			read: () => view.current && whereIn(view.current),
			show: (list) => view.current?.dispatch({ effects: setCarets.of(list) }),
			offset: (pos) =>
				view.current ? place(view.current.state.sliceDoc(), pos).at : 0,
			reveal: (at, reading) =>
				view.current ? reveal(view.current, at, reading) : () => {},
			watch: (listener) => {
				watchers.add(listener)
				return () => watchers.delete(listener)
			},
		}
		return {
			carets,
			focus: () => view.current?.focus(),
			blur: () => view.current?.contentDOM.blur(),
			getHeadings: all,
			scrollToHeading: (heading) => {
				const pos =
					typeof heading === 'number' ? all()[heading]?.pos : heading.pos
				if (pos !== undefined && view.current) scrollToPos(view.current, pos)
			},
			undo: () => {
				if (view.current) undo(view.current)
			},
			subscribe: (listener) => {
				listeners.add(listener)
				return () => listeners.delete(listener)
			},
			isFocused: () => (view.current ? hasFocus(view.current.state) : false),
			get view() {
				return view.current
			},
		}
	}, [listeners, watchers])

	return <div ref={mount} className="kb-editor" />
}

export default MarkdownEditor
