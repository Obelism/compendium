import { history, insertNewlineKeepIndent, undo } from '@codemirror/commands'
import { insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import {
	Compartment,
	EditorSelection,
	EditorState,
	type StateCommand,
	Transaction,
	type TransactionSpec,
} from '@codemirror/state'
import { showTooltip, type EditorView } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import {
	cycleHeading,
	indentItem,
	insertBlock,
	nextCell,
	outdentItem,
	previousCell,
	toggleBold,
	toggleChecklist,
	toggleItalic,
	toggleList,
	toggleTask,
} from './commands'
import { anchorHeading, slug } from './anchor'
import { blockField, buildInline } from './decorations'
import { setFocused } from './reveal'
import { editorExtensions } from './setup'
import { openSlash } from './slash'
import { filterSlash } from './slash-items'
import { openPicker } from './picker'
import { parseTable, splitRow } from './table'
import { linkHref } from './inline'
import { clean, headings, headingsIn, parser } from './parser'
import {
	escapeLabel,
	linkMarkdown,
	minimalChange,
	minimalChanges,
	webUrl,
} from './text'

const create = (doc: string, anchor = 0, head = anchor) =>
	EditorState.create({
		doc,
		selection: { anchor, head },
		extensions: [editorExtensions, history()],
	})

// "|" marks the caret, or the two ends of a selection
function marked(text: string) {
	const anchor = text.indexOf('|')
	const rest = text.slice(0, anchor) + text.slice(anchor + 1)
	const second = rest.indexOf('|')
	return second < 0
		? create(rest, anchor)
		: create(rest.slice(0, second) + rest.slice(second + 1), anchor, second)
}

const show = (state: EditorState) => {
	const { from, to } = state.selection.main
	const doc = state.sliceDoc()
	return from === to
		? `${doc.slice(0, from)}|${doc.slice(from)}`
		: `${doc.slice(0, from)}|${doc.slice(from, to)}|${doc.slice(to)}`
}

function run(command: StateCommand, input: string) {
	let state = marked(input)
	const handled = command({
		state,
		dispatch: (tr: Transaction) => {
			state = tr.state
		},
	})
	return handled ? show(state) : false
}

const decorate = (state: EditorState) => {
	const found: string[] = []
	const all = [{ from: 0, to: state.doc.length }]
	for (const set of [buildInline(state, all), state.field(blockField).deco])
		for (const cursor = set.iter(); cursor.value; cursor.next())
			found.push(
				`${cursor.value.spec.class ?? cursor.value.spec.widget?.constructor.name ?? 'hide'}@${cursor.from}-${cursor.to}`,
			)
	return found
}

const NASTY = [
	'',
	'\n',
	'\n\n\n',
	'no final newline',
	'extra\n\n\n',
	'crlf\r\n\r\n- a\r\n- [ ] b\r\n\r\n```\r\ncode\r\n```\r\n',
	'mixed\r\nendings\nand\ra bare one',
	'trailing spaces   \n\ttab\t\n  \n',
	'nbsp\u00a0here and\u2028separator',
	'* star\n+ plus\n1) paren\n007. seven\n-\ttab after',
	'| a | b |\n|:--|--:|\n| `x\\|y` |\n',
	'<div onclick="x">\n<script>alert(1)</script>\n</div>',
	'emoji 👩‍👩‍👧 é e\u0301',
	'[ref]: /d/abc\n\n[a][ref] [ref] ![img](https://example.com/a.png)',
	'> # quoted\n> - [x] done\n>\n> ```js\n> a\n> ```',
	'![a\nb](/x) [c\nd](/y)',
	'- item\n\n  ```\n  indented fence\n  ```',
	'Setext\n===\n\nSub\n---\n#\n## \n***',
]

describe('losslessness', () => {
	it.each(NASTY)('keeps %j as it is', (doc) => {
		const state = create(doc)
		expect(state.sliceDoc()).toBe(doc)
		expect(state.doc.length).toBe(doc.length)
		// Every reveal state builds, and none of it changes the text
		const focused = state.update({
			effects: setFocused.of(true),
			selection: { anchor: 0, head: state.doc.length },
		}).state
		expect(() => [decorate(state), decorate(focused)]).not.toThrow()
		expect(focused.sliceDoc()).toBe(doc)
		expect(() => headings(doc)).not.toThrow()
	})

	it('changes only the edited range', () => {
		const doc = NASTY.join('\n')
		const state = create(doc)
		const next = state.update({ changes: { from: 10, insert: 'X' } }).state
		expect(next.sliceDoc()).toBe(`${doc.slice(0, 10)}X${doc.slice(10)}`)
	})

	it('keeps every other byte of a CRLF document edited in place', () => {
		const doc = '# a\r\n\r\n- b\r\n'
		const next = create(doc).update({ changes: { from: 3, insert: 'x' } }).state
		expect(next.sliceDoc()).toBe('# ax\r\n\r\n- b\r\n')
	})

	it('keeps a line\'s "\\r" on Enter', () => {
		const list = insertNewlineContinueMarkupCommand({ nonTightLists: false })
		expect(run(list, '- a|\r\n- b')).toBe('- a\n- |\r\n- b')
		expect(run(insertNewlineKeepIndent, 'a|\r\nb')).toBe('a\n|\r\nb')
	})

	it('keeps the caret before "\\r"', () => {
		const next = create('ab\r\ncd').update({ selection: { anchor: 3 } }).state
		expect(next.selection.main.head).toBe(2)
	})

	it('reads headings, lists, tasks and tables despite "\\r"', () => {
		const doc =
			'# A\r\n\r\n- [ ] b\r\n\r\n| c | d |\r\n| - | - |\r\n| 1 | 2 |\r\n\r\n```\r\ne\r\n```\r\n\r\nF\r\n---\r\n'
		expect(headings(doc).map((heading) => heading.text)).toEqual(['A', 'F'])
		const found = decorate(create(doc)).join()
		for (const name of ['Checkbox', 'TableWidget', 'cm-kb-code-last'])
			expect(found).toContain(name)
		const table = parseTable('| c | d |\r\n| - | -: |\r\n| 1 | 2 |\r')
		expect(table.align).toEqual([null, 'right'])
		expect(table.rows[0]?.map((cell) => cell.text)).toEqual(['1', '2'])
	})
})

describe('preview', () => {
	it('hides marks except on the lines the selection touches', () => {
		const state = create('**a**\n**b**')
		expect(decorate(state)).toContain('hide@0-2')
		const focused = state.update({ effects: setFocused.of(true) }).state
		expect(decorate(focused)).toContain('cm-kb-mark@0-2')
		expect(decorate(focused)).toContain('hide@6-8')
	})

	it('renders a table until the selection enters it', () => {
		const state = create('x\n\n| a |\n| - |\n| 1 |')
		expect(decorate(state)).toContain('TableWidget@3-20')
		const inside = state.update({
			effects: setFocused.of(true),
			selection: { anchor: 11 },
		}).state
		expect(decorate(inside).join()).not.toContain('TableWidget')
	})

	it('links only safe URLs', () => {
		const found = decorate(create('[a](javascript:x) [b](/d/1)')).join()
		expect(found.match(/cm-kb-link/g)).toHaveLength(1)
	})
})

describe('headings', () => {
	it('uses the parser, and positions are offsets', () => {
		const text =
			'# One\r\n\n```\n# not\n```\n## **Two** [x](/y) ##\nThree\n---\n'
		expect(headings(text)).toEqual([
			{ level: 1, text: 'One', pos: 0 },
			{ level: 2, text: 'Two x', pos: text.indexOf('## ') },
			{ level: 2, text: 'Three', pos: text.indexOf('Three') },
		])
	})
})

describe('anchors', () => {
	it('slugs like GitHub and numbers repeats', () => {
		expect(slug('Backup & restore, v2.0!')).toBe('backup--restore-v20')
		expect(slug('Crème_brûlée 日本')).toBe('crème_brûlée-日本')
		const found = headings('# A b\n## A b\n## C')
		expect(anchorHeading(found, '#a-b')?.pos).toBe(0)
		expect(anchorHeading(found, '#a-b-1')?.pos).toBe(6)
		expect(anchorHeading(found, '#%63')?.text).toBe('C')
		expect(anchorHeading(found, '#nope')).toBeUndefined()
		expect(anchorHeading(found, '#%')).toBeUndefined()
	})
})

describe('single tildes', () => {
	it('strike through like the old view', () => {
		const found = decorate(create('~two words~ and ~~two~~ but a ~ b'))
		expect(found.filter((d) => d.startsWith('cm-kb-del'))).toEqual([
			'cm-kb-del@0-11',
			'cm-kb-del@16-23',
		])
	})
})

describe('commands', () => {
	it('toggles bold and italic', () => {
		expect(run(toggleBold, '|word |x')).toBe('**|word|** x')
		expect(run(toggleBold, '**|word|**')).toBe('|word|')
		expect(run(toggleBold, '**wo|rd**')).toBe('wo|rd')
		expect(run(toggleBold, 'a |')).toBe('a **|**')
		expect(run(toggleBold, 'a **|**')).toBe('a |')
		expect(run(toggleItalic, '|a|')).toBe('_|a|_')
		expect(run(toggleItalic, '_|a|_')).toBe('|a|')
		expect(run(toggleItalic, 'a|b|c')).toBe('a*|b|*c')
		expect(run(toggleItalic, 'a*|b|*c')).toBe('a|b|c')
	})

	it('cycles headings', () => {
		expect(run(cycleHeading, 'a|')).toBe('## a|')
		expect(run(cycleHeading, '## a|')).toBe('### a|')
		expect(run(cycleHeading, '### a|')).toBe('a|')
		expect(run(cycleHeading, '# a|')).toBe('## a|')
	})

	it('toggles lists and checklists', () => {
		expect(run(toggleList, '|a\nb|')).toBe('- |a\n- b|')
		expect(run(toggleList, '- a|')).toBe('a|')
		expect(run(toggleChecklist, '- a|')).toBe('- [ ] a|')
		expect(run(toggleChecklist, '> a|')).toBe('> - [ ] a|')
		expect(run(toggleList, '- [x] a|')).toBe('- a|')
	})

	it('continues and ends lists, tasks and quotes', () => {
		const enter = insertNewlineContinueMarkupCommand({ nonTightLists: false })
		expect(run(enter, '- a|')).toBe('- a\n- |')
		expect(run(enter, '1. a|')).toBe('1. a\n2. |')
		expect(run(enter, '- [x] a|')).toBe('- [x] a\n- [ ] |')
		expect(run(enter, '> a|')).toBe('> a\n> |')
		expect(run(enter, '- a\n- |')).toBe('- a\n|')
		expect(run(enter, 'plain|')).toBe(false)
	})

	it('indents only under a sibling, so Tab can move on', () => {
		expect(run(indentItem, '- a\n- b|')).toBe('- a\n  - b|')
		expect(run(indentItem, '1. a\n2. b|')).toBe('1. a\n   2. b|')
		expect(run(indentItem, '- a|')).toBe(false)
		expect(run(indentItem, '- a\n  - b|')).toBe(false)
		expect(run(indentItem, 'text|')).toBe(false)
		expect(run(outdentItem, '- a\n  - b|')).toBe('- a\n- b|')
		expect(run(outdentItem, '- a|')).toBe(false)
	})

	it('toggles a task by its one character, undoably', () => {
		const doc = '- [ ] a\r\n- [x] b'
		let state = create(doc)
		state = toggleTask(state, 0)?.state ?? state
		expect(state.sliceDoc()).toBe(
			'- [x] a\r\n- [ ] b'.replace('[ ] b', '[x] b'),
		)
		undo({ state, dispatch: (tr) => (state = tr.state) })
		expect(state.sliceDoc()).toBe(doc)
	})

	it('inserts blocks over the typed query', () => {
		const insert = (doc: string, kind: 'table' | 'code' | 'heading') => {
			const from = doc.indexOf('/')
			return show(insertBlock(create(doc), from, doc.length, kind).state)
		}
		expect(insert('/he', 'heading')).toBe('## |')
		expect(insert('/co', 'code')).toBe('```\n|\n```')
		expect(insert('text\n/ta', 'table')).toBe(
			'text\n\n| |Column| | Column |\n| --- | --- |\n|  |  |',
		)
	})
})

describe('tables', () => {
	it('splits on unescaped pipes, also in code', () => {
		const texts = (line: string) => splitRow(line).map((cell) => cell.text)
		expect(texts('| a | b |')).toEqual(['a', 'b'])
		expect(texts('a | b')).toEqual(['a', 'b'])
		expect(texts('| a \\| b | c |')).toEqual(['a \\| b', 'c'])
		expect(texts('| `x|y` |')).toEqual(['`x', 'y`'])
		expect(texts('| `x\\|y` |')).toEqual(['`x\\|y`'])
		expect(texts('|   |')).toEqual([''])
	})

	it('gives every cell its offset, and pads short rows', () => {
		const source = '| a | b |\n|:-|-:|\n| one |'
		const table = parseTable(source)
		expect(table.align).toEqual(['left', 'right'])
		expect(table.rows[0]?.map((cell) => cell.text)).toEqual(['one', ''])
		for (const cell of [...table.header, ...(table.rows[0]?.slice(0, 1) ?? [])])
			expect(source.slice(cell.from, cell.from + cell.text.length)).toBe(
				cell.text,
			)
	})
})

describe('text', () => {
	it('finds the smallest change', () => {
		for (const [from, to] of [
			['abc', 'abXc'],
			['aaaa', 'aa'],
			['', 'a'],
			['a\r\nb', 'a\nb'],
			['x😀y', 'x😁y'],
		] as const) {
			const change = minimalChange(from, to) ?? { from: 0, to: 0, insert: '' }
			expect(
				from.slice(0, change.from) + change.insert + from.slice(change.to),
			).toBe(to)
		}
		expect(minimalChange('a', 'a')).toBeNull()
		expect(minimalChange('hello world', 'hello there world')).toEqual({
			from: 6,
			to: 6,
			insert: 'there ',
		})
		expect(minimalChange('x😀y', 'x😁y')).toMatchObject({ from: 1, to: 3 })
	})

	it('keeps the selection through an external change', () => {
		const state = create('one two', 4, 7)
		const next = state.update({
			changes: minimalChange('one two', 'zero one two') ?? [],
		}).state
		expect(next.sliceDoc(next.selection.main.from)).toBe('two')
		expect(EditorSelection.single(9, 12).main.eq(next.selection.main)).toBe(
			true,
		)
	})

	it('escapes link labels and wraps awkward URLs', () => {
		expect(escapeLabel('a [b] \\c\nd')).toBe('a \\[b\\] \\\\c d')
		expect(escapeLabel('`x` | <y>')).toBe('\\`x\\` \\| \\<y>')
		expect(linkMarkdown('a', 'https://x.test/(y)')).toBe(
			'[a](https://x.test/(y))',
		)
		expect(linkMarkdown('a', 'https://x.test/y)')).toBe(
			'[a](<https://x.test/y)>)',
		)
		expect(webUrl('https://x.test')).toBe(true)
		expect(webUrl('javascript:alert(1)')).toBe(false)
		expect(webUrl('https://x.test and more')).toBe(false)
	})

	it('filters the slash menu by word starts', () => {
		const ids = (query: string) => filterSlash(query).map((item) => item.id)
		expect(ids('')).toHaveLength(6)
		expect(ids('li')).toEqual(['list', 'page'])
		expect(ids('page')).toEqual(['page'])
		expect(ids('check')).toEqual(['checklist'])
		expect(ids('zzz')).toEqual([])
	})
})

describe('link targets', () => {
	const targets = (doc: string) => {
		const found: (string | undefined)[] = []
		parser.parse(doc).iterate({
			enter: (node) => {
				if (node.name === 'Link' || node.name === 'Image')
					found.push(
						linkHref(node.node, (a, b) => doc.slice(a, b), new Map())?.href,
					)
			},
		})
		return found
	}
	const links = (doc: string) =>
		decorate(create(doc)).filter((d) => d.startsWith('cm-kb-link'))

	it('takes the URL after the label, not one inside it', () => {
		expect(targets('[see https://a.test](https://b.test)')).toEqual([
			'https://b.test',
		])
		expect(targets('[<https://a.test>](/d/b)')).toEqual(['/d/b'])
	})

	it('never nests one link in another', () => {
		for (const label of [
			'https://a.test',
			'<https://a.test>',
			'*see https://a.test*',
		])
			expect(links(`[${label}](/d/b)`)).toHaveLength(1)
		// Brackets that link nowhere keep their URL clickable
		expect(links('[see https://a.test]')).toHaveLength(1)
	})

	it('opens the link around an image', () => {
		expect(targets('[![a](https://x.test/i.png)](/d/x)')).toEqual([
			'/d/x',
			'https://x.test/i.png',
		])
		const image = buildInline(create('[![a](/i.png)](/d/x)'), [
			{ from: 0, to: 20 },
		])
		const nested: boolean[] = []
		for (const at = image.iter(); at.value; at.next())
			if (at.value.spec.widget) nested.push(at.value.spec.widget.nested)
		expect(nested).toEqual([true])
	})
})

describe('lists', () => {
	it('keeps the indentation of code at any depth', () => {
		const doc = '- a\n  - b\n\n    ```\n    if\n      deeper\n    ```'
		const indented = [doc.indexOf('    if'), doc.indexOf('      deeper')]
		const found = decorate(create(doc))
		for (const from of indented)
			expect(found.filter((d) => d.startsWith(`hide@${from}-`))).toEqual([])
	})

	it('sizes the marker on task and numbered items, and their other lines', () => {
		const found = decorate(create('- [ ] a\n  b\n\n10. c\n    d')).join()
		expect(found.match(/cm-kb-task-item/g)).toHaveLength(2)
		expect(found.match(/cm-kb-num-3/g)).toHaveLength(2)
	})

	it("keeps a parent's marker width off nested items", () => {
		const found = decorate(create('- [ ] a\n  - b\n    c')).join()
		expect(found.match(/cm-kb-task-item/g)).toHaveLength(1)
	})
})

describe('read-only', () => {
	const popups = (state: EditorState) =>
		state.facet(showTooltip).filter(Boolean).length

	it('closes the page picker and the slash menu, and opens neither', () => {
		const lock = new Compartment()
		let state = EditorState.create({
			doc: '',
			extensions: [editorExtensions, lock.of([])],
		})
		const view = {
			get state() {
				return state
			},
			dispatch: (spec: TransactionSpec) => {
				state = state.update(spec).state
			},
			focus: () => view.dispatch({ effects: setFocused.of(true) }),
		} as unknown as EditorView
		openSlash(view)
		view.dispatch(openPicker(0, 0, ''))
		expect(popups(state)).toBe(2)
		view.dispatch({
			effects: lock.reconfigure(EditorState.readOnly.of(true)),
		})
		expect(popups(state)).toBe(0)
		openSlash(view)
		view.dispatch(openPicker(0, 0, ''))
		expect(popups(state)).toBe(0)
		expect(state.sliceDoc()).toBe('/')
	})
})

describe('long lines', () => {
	it.each([
		['spaces', `${' '.repeat(500_000)}x`],
		['spaces after a pipe', `| - |${' '.repeat(500_000)}x `],
		['delimiter cells', '| - '.repeat(125_000)],
		['delimiter cells that fail', `${'| - '.repeat(125_000)}x `],
	])('cleans %s quickly', (_, line) => {
		const start = performance.now()
		clean(line)
		expect(performance.now() - start).toBeLessThan(50)
	})

	it.each([
		['brackets', '['],
		['half links', '[]('],
		['emphasis openers', ' _a'],
		['bold openers', '**'],
	])('reads a heading of %s quickly', (_, part) => {
		const doc = `# ${part.repeat(10_000)}`
		const tree = parser.parse(doc)
		const start = performance.now()
		headingsIn(tree, (from, to) => doc.slice(from, to))
		expect(performance.now() - start).toBeLessThan(100)
	})
})

describe('changes from elsewhere', () => {
	const merge = (state: EditorState, to: string) =>
		state.update({
			changes: minimalChanges(state.sliceDoc(), to),
			annotations: Transaction.addToHistory.of(false),
		}).state

	it('are made one by one, leaving what lies between them', () => {
		const from = 'first\nsecond\nthird\nfourth\nfifth'
		const to = 'AGENT first\nsecond\nthird\nfourth\nAGENT fifth'
		expect(minimalChanges(from, to)).toEqual([
			{ from: 0, to: 0, insert: 'AGENT ' },
			{ from: 26, to: 26, insert: 'AGENT ' },
		])
		expect(show(merge(create(from, 15), to))).toBe(
			'AGENT first\nsecond\nth|ird\nfourth\nAGENT fifth',
		)
	})

	it('leave undo taking back only what was typed', () => {
		let state = create('one\ntwo\nthree', 7)
		state = state.update({
			changes: { from: 7, insert: ' mine' },
			userEvent: 'input.type',
		}).state
		state = merge(state, 'ONE\ntwo mine\nTHREE')
		undo({ state, dispatch: (tr) => (state = tr.state) })
		expect(state.sliceDoc()).toBe('ONE\ntwo\nTHREE')
	})

	it.each([
		['', 'a\nb'],
		['a\nb', ''],
		['x 😀 y\nz', 'x 😁 y\nz!'],
		['a\r\nb\r\n', 'a\nb\r\nc'],
		['same', 'same'],
		['a\n'.repeat(3000), 'b\n'.repeat(3000)],
	])('turn %j into the other text', (from, to) => {
		const changes = minimalChanges(from, to)
		let out = from
		for (const change of [...changes].reverse()) {
			out = out.slice(0, change.from) + change.insert + out.slice(change.to)
		}
		expect(out).toBe(to)
	})
})

describe('Tab in a table', () => {
	// Pipes belong to the table, so "^" marks the caret
	const press = (command: StateCommand, input: string) => {
		const anchor = input.indexOf('^')
		let state = create(input.replace('^', ''), anchor)
		const handled = command({ state, dispatch: (tr) => (state = tr.state) })
		if (!handled) return false
		const { from, to } = state.selection.main
		const doc = state.sliceDoc()
		const end = from === to ? '' : doc.slice(from, to) + '^'
		return doc.slice(0, from) + '^' + end + doc.slice(to)
	}
	const table = '| a | b |\n| --- | --- |\n| c |  |'

	it('selects the next cell, and the previous one with Shift', () => {
		expect(press(nextCell, '| a^ | b |\n| --- | --- |\n| c |  |')).toBe(
			'| a | ^b^ |\n| --- | --- |\n| c |  |',
		)
		expect(press(nextCell, '| a | b^ |\n| --- | --- |\n| c |  |')).toBe(
			'| a | b |\n| --- | --- |\n| ^c^ |  |',
		)
		expect(press(nextCell, '| a | b |\n| --- | --- |\n| c^ |  |')).toBe(
			'| a | b |\n| --- | --- |\n| c | ^ |',
		)
		expect(press(previousCell, '| a | b |\n| --- | --- |\n| c^ |  |')).toBe(
			'| a | ^b^ |\n| --- | --- |\n| c |  |',
		)
	})

	it.each([
		['', `${table}\n\n^`],
		['\n', `${table}\n\n^`],
		['\n\ntext', `${table}\n\n^\n\ntext`],
		['\n\n', `${table}\n\n^`],
		['\n\n\ntext', `${table}\n\n^\n\ntext`],
	])('leaves it after the last cell, before %j', (after, expected) => {
		const before = `| a | b |\n| --- | --- |\n| c | ^ |${after}`
		expect(press(nextCell, before)).toBe(expected)
	})

	it('is left to the browser elsewhere', () => {
		expect(press(nextCell, 'plain^ text')).toBe(false)
		expect(press(previousCell, `^| a | b |\n| --- | --- |`)).toBe(false)
	})
})
