import { indentLess } from '@codemirror/commands'
import { syntaxTree } from '@codemirror/language'
import {
	EditorSelection,
	type ChangeSpec,
	type EditorState,
	type Line,
	type StateCommand,
} from '@codemirror/state'
import type { SyntaxNode } from '@lezer/common'
import { within } from './parser'
import { splitRow, type Cell } from './table'

const MARKS = {
	StrongEmphasis: '**',
	Emphasis: '_',
} as const

function toggleInline(name: keyof typeof MARKS): StateCommand {
	return ({ state, dispatch }) => {
		if (state.readOnly) return false
		const spec = state.changeByRange((range) => {
			let { from, to } = range
			const text = state.sliceDoc(from, to)
			from += text.length - text.trimStart().length
			to -= text.length - text.trimEnd().length
			if (from > to) from = to = range.from
			// "_" inside a word is not emphasis
			const around = state.sliceDoc(from - 1, from) + state.sliceDoc(to, to + 1)
			const mark =
				name === 'Emphasis' && /[\p{L}\p{N}]/u.test(around) ? '*' : MARKS[name]

			let node: ReturnType<typeof within> = null
			for (const side of [1, -1] as const) {
				node ??= within(syntaxTree(state).resolveInner(from, side), name)
				if (node && (node.from > from || node.to < to)) node = null
			}
			const open = node?.firstChild
			const close = node?.lastChild
			if (open && close) {
				const length = open.to - open.from
				const inner = (pos: number) =>
					Math.min(Math.max(pos, open.to), close.from) - length
				return {
					changes: [
						{ from: open.from, to: open.to },
						{ from: close.from, to: close.to },
					],
					range: EditorSelection.range(inner(from), inner(to)),
				}
			}
			// An empty pair parses as something else
			if (
				from === to &&
				state.sliceDoc(from - mark.length, from + mark.length) === mark + mark
			) {
				return {
					changes: { from: from - mark.length, to: from + mark.length },
					range: EditorSelection.cursor(from - mark.length),
				}
			}
			return {
				changes: [
					{ from, insert: mark },
					{ from: to, insert: mark },
				],
				range: EditorSelection.range(from + mark.length, to + mark.length),
			}
		})
		dispatch(state.update(spec, { userEvent: 'input.format' }))
		return true
	}
}

export const toggleBold = toggleInline('StrongEmphasis')
export const toggleItalic = toggleInline('Emphasis')

function selectedLines(state: EditorState) {
	const lines = new Map<number, Line>()
	for (const { from, to } of state.selection.ranges) {
		const last = state.doc.lineAt(to)
		let n = state.doc.lineAt(from).number
		// A selection ending at a line's start doesn't include it
		const end = to > from && to === last.from ? last.number - 1 : last.number
		for (; n <= end; n++) lines.set(n, state.doc.line(n))
	}
	return [...lines.values()]
}

// Quote marks and indent, list marker, task box
const PREFIX =
	/^((?:[ \t]*>[ \t]?)*[ \t]*)((?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$))?(\[[ xX]\](?:[ \t]+|$))?/

function linePrefixes(
	state: EditorState,
	lines: Line[],
	next: (parts: RegExpExecArray, index: number) => string,
	dispatch: Parameters<StateCommand>[0]['dispatch'],
) {
	const changes: ChangeSpec[] = []
	lines.forEach((line, i) => {
		const parts = PREFIX.exec(line.text)
		if (!parts) return
		const keep = parts[1]?.length ?? 0
		const insert = next(parts, i)
		if (insert !== parts[0].slice(keep))
			changes.push({
				from: line.from + keep,
				to: line.from + parts[0].length,
				insert,
			})
	})
	return dispatchChanges(state, dispatch, changes)
}

// The caret stays after what is inserted at it
function dispatchChanges(
	state: EditorState,
	dispatch: Parameters<StateCommand>[0]['dispatch'],
	changes: ChangeSpec[],
	userEvent = 'input.format',
) {
	const set = state.changes(changes)
	dispatch(
		state.update({
			changes: set,
			selection: state.selection.map(set, 1),
			userEvent,
		}),
	)
	return true
}

export const cycleHeading: StateCommand = ({ state, dispatch }) => {
	if (state.readOnly) return false
	const lines = selectedLines(state)
	const level = /^ {0,3}(#{1,6})(?:\s|$)/.exec(lines[0]?.text ?? '')?.[1]
		?.length
	const next = !level || level < 2 ? '## ' : level === 2 ? '### ' : ''
	const changes = lines.map((line) => ({
		from: line.from,
		to:
			line.from +
			(/^(?: {0,3}#{1,6}(?:[ \t]+|$))?/.exec(line.text)?.[0].length ?? 0),
		insert: next,
	}))
	return dispatchChanges(state, dispatch, changes)
}

function toggleItems(task: boolean): StateCommand {
	return ({ state, dispatch }) => {
		if (state.readOnly) return false
		let lines = selectedLines(state)
		if (lines.length > 1) lines = lines.filter((line) => line.text.trim())
		const on = lines.every((line) => {
			const parts = PREFIX.exec(line.text)
			return parts?.[2] && Boolean(parts[3]) === task
		})
		return linePrefixes(
			state,
			lines,
			(parts) => {
				if (on) return ''
				const marker = parts[2] ? `${parts[2].trimEnd()} ` : '- '
				return task ? `${marker}${parts[3] ?? '[ ] '}` : marker
			},
			dispatch,
		)
	}
}

export const toggleList = toggleItems(false)
export const toggleChecklist = toggleItems(true)

// The position of the character between the brackets
export function taskMark(line: Line) {
	const parts = PREFIX.exec(line.text)
	if (!parts?.[2] || !parts[3]) return null
	return line.from + (parts[1]?.length ?? 0) + parts[2].length + 1
}

export function toggleTask(state: EditorState, pos: number) {
	const at = taskMark(state.doc.lineAt(pos))
	if (at === null || state.readOnly) return null
	return state.update({
		changes: {
			from: at,
			to: at + 1,
			insert: state.sliceDoc(at, at + 1) === ' ' ? 'x' : ' ',
		},
		userEvent: 'input.toggle',
	})
}

const ITEM = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]+)/

// Nests under the previous sibling; false lets Tab move focus on
export const indentItem: StateCommand = ({ state, dispatch }) => {
	if (state.readOnly) return false
	const lines = selectedLines(state)
	const first = lines[0]
	const item = first && ITEM.exec(first.text)
	if (!first || !item) return false
	const indent = (item[1] ?? '').length
	let width = 0
	for (let n = first.number - 1; n > 0; n--) {
		const line = state.doc.line(n)
		if (!line.text.trim()) continue
		const above = ITEM.exec(line.text)
		const depth = line.text.length - line.text.trimStart().length
		if (above && depth <= indent) {
			if (depth === indent) width = (above[2] ?? '').length
			break
		}
		if (depth < indent) break
	}
	if (!width) return false
	const changes = lines.map((line) => ({
		from: line.from,
		insert: ' '.repeat(width),
	}))
	return dispatchChanges(state, dispatch, changes, 'input.indent')
}

export const outdentItem: StateCommand = (target) => {
	const first = selectedLines(target.state)[0]
	const item = first && ITEM.exec(first.text)
	if (!item?.[1]) return false
	return indentLess(target)
}

function tableAt(state: EditorState, pos: number) {
	for (const side of [-1, 1] as const) {
		let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
		for (; node; node = node.parent) if (node.name === 'Table') return node
	}
}

// To the first empty line the table would not take as a row
function leaveTable(state: EditorState, end: number) {
	const last = state.doc.lineAt(end).number
	const blank = (n: number) =>
		n <= state.doc.lines && !state.doc.line(n).text.trim()
	const more = (n: number) => (n <= state.doc.lines ? '\n' : '')
	let from: number
	let insert = ''
	let anchor: number
	if (!blank(last + 1)) {
		from = end
		insert = '\n\n' + more(last + 1)
		anchor = from + 2
	} else if (!blank(last + 2)) {
		from = state.doc.line(last + 1).to
		insert = '\n' + more(last + 2)
		anchor = from + 1
	} else {
		from = anchor = state.doc.line(last + 2).from
		if (last + 3 <= state.doc.lines && !blank(last + 3)) insert = '\n'
	}
	return state.update({
		changes: { from, insert },
		selection: { anchor },
		scrollIntoView: true,
		userEvent: insert ? 'input' : 'select',
	})
}

function toCell(step: 1 | -1): StateCommand {
	return ({ state, dispatch }) => {
		const { head } = state.selection.main
		const table = tableAt(state, head)
		if (!table) return false
		const cells: (Cell & { start: number })[] = []
		for (let row = table.firstChild; row; row = row.nextSibling) {
			if (row.name !== 'TableHeader' && row.name !== 'TableRow') continue
			const text = state.sliceDoc(row.from, row.to)
			for (const cell of splitRow(text, row.from)) {
				const pipe = text.lastIndexOf('|', cell.from - row.from - 1)
				cells.push({ ...cell, start: row.from + pipe + 1 })
			}
		}
		const index = cells.findLastIndex((cell) => cell.start <= head) + step
		const cell = cells[index]
		if (cell) {
			dispatch(
				state.update({
					selection: { anchor: cell.from, head: cell.from + cell.text.length },
					scrollIntoView: true,
					userEvent: 'select',
				}),
			)
		} else if (step > 0) dispatch(leaveTable(state, table.to))
		return !!cell || step > 0
	}
}

export const nextCell = toCell(1)
export const previousCell = toCell(-1)

export type Block = 'heading' | 'list' | 'checklist' | 'table' | 'code'

// Inserts a block's Markdown over `from`..`to`, the typed "/query"
export function insertBlock(
	state: EditorState,
	from: number,
	to: number,
	kind: Block,
) {
	const line = state.doc.lineAt(from)
	const indent = state.sliceDoc(line.from, from)
	let insert = { heading: '## ', list: '- ', checklist: '- [ ] ' }[
		kind as 'list'
	]
	let anchor = insert?.length ?? 0
	let head = anchor
	if (kind === 'code') {
		insert = `\`\`\`\n${indent}\n${indent}\`\`\``
		anchor = head = 4 + indent.length
	}
	if (kind === 'table') {
		insert = '| Column | Column |\n| --- | --- |\n|  |  |'
		anchor = 2
		head = 8
		// Text on an adjacent line would join the table
		const before =
			line.number > 1 && state.doc.line(line.number - 1).text.trim()
		const after =
			line.number < state.doc.lines &&
			state.doc.line(line.number + 1).text.trim()
		if (before) {
			insert = `\n${insert}`
			anchor++
			head++
		}
		if (after || state.sliceDoc(to, line.to).trim()) insert += '\n'
		from = line.from
	}
	return state.update({
		changes: { from, to, insert },
		selection: { anchor: from + anchor, head: from + head },
		userEvent: 'input.complete',
		scrollIntoView: true,
	})
}
