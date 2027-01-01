import { EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { posOf } from '../live/place'
import { caretField, external, setCarets, type RemoteCaret } from './carets'

const TEXT = 'First line.\nSecond line.'

const remote = (from: string, anchor: number, head = anchor): RemoteCaret => ({
	id: 'a',
	label: 'ada',
	tint: 'sky',
	caret: { anchor: posOf(from, anchor), head: posOf(from, head) },
})

const start = (text = TEXT) =>
	EditorState.create({ doc: text, extensions: caretField })

const show = (state: EditorState, ...carets: RemoteCaret[]) =>
	state.update({ effects: setCarets.of(carets) }).state

const change = (
	state: EditorState,
	from: number,
	insert: string,
	{ to = from, theirs = false } = {},
) =>
	state.update({
		changes: { from, to, insert },
		annotations: theirs ? [external.of(true)] : [],
	}).state

const where = (state: EditorState) =>
	state.field(caretField).map(({ anchor, head }) => [anchor, head])

describe('remote carets', () => {
	it('stay with their text through typing here', () => {
		let state = show(start(), remote(TEXT, 12, 18))
		state = change(state, 0, 'New. ')
		expect(where(state)).toEqual([[17, 23]])
		state = change(state, 17, 'Mine. ')
		expect(where(state)[0]?.[1]).toBe(29)
		state = change(state, 5, '', { to: state.doc.length })
		expect(where(state)).toEqual([[5, 5]])
	})

	it('keep their place at typing here, and move with their own', () => {
		const state = show(start(), remote(TEXT, 11))
		expect(where(change(state, 11, ' Mine.'))).toEqual([[11, 11]])
		expect(where(change(state, 11, ' Theirs.', { theirs: true }))).toEqual([
			[19, 19],
		])
	})

	it('are placed anew when the text they were read in arrives', () => {
		const theirs = TEXT.replace('Second', 'A much longer and newer second')
		const at = theirs.indexOf(' second')
		let state = show(start(), remote(theirs, at))
		state = change(state, 12, 'A much longer and newer s', {
			to: 13,
			theirs: true,
		})
		expect(state.sliceDoc()).toBe(theirs)
		expect(where(state)).toEqual([[at, at]])
	})

	it('are not placed again for the same message, and go with their person', () => {
		const first = remote(TEXT, 12)
		let state = change(show(start(), first), 0, 'x')
		state = show(state, { ...first, label: 'You' })
		expect(where(state)).toEqual([[13, 13]])
		expect(where(show(state))).toEqual([])
	})

	it('read only around the caret while typing', () => {
		const state = show(start('x'.repeat(1000)), remote('x'.repeat(1000), 500))
		const reads: number[] = []
		const slice = state.sliceDoc.bind(state)
		const tr = state.update({ changes: { from: 0, insert: 'y' } })
		Object.defineProperty(tr.state, 'sliceDoc', {
			value: (from = 0, to = tr.state.doc.length) => {
				reads.push(to - from)
				return slice(from, to)
			},
		})
		expect(where(tr.state)).toEqual([[501, 501]])
		expect(Math.max(...reads)).toBeLessThan(3)
	})

	it('stay between surrogate pairs', () => {
		const state = show(start('a😀b'), remote('a😀b', 3))
		const replaced = change(state, 1, '😎', { to: 3, theirs: true })
		const [at] = where(replaced)[0] as number[]
		expect([1, 3]).toContain(at)
	})
})
