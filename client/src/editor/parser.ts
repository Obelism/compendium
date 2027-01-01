import { markdownLanguage } from '@codemirror/lang-markdown'
import { Language, LanguageSupport, syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import {
	Parser,
	type Input,
	type SyntaxNode,
	type Tree,
	type TreeFragment,
} from '@lezer/common'
import type {
	DelimiterType,
	MarkdownConfig,
	MarkdownParser,
} from '@lezer/markdown'

const TILDE: DelimiterType = {
	resolve: 'Strikethrough',
	mark: 'StrikethroughMark',
}

// "~one~" strikes through too, as in remark-gfm
const singleTilde: MarkdownConfig = {
	parseInline: [
		{
			name: 'SingleTilde',
			before: 'Subscript',
			parse(cx, next, pos) {
				const before = cx.slice(pos - 1, pos)
				const after = cx.slice(pos + 1, pos + 2)
				if (next !== 126 || before === '~' || after === '~') return -1
				return cx.addDelimiter(
					TILDE,
					pos,
					pos + 1,
					/\S/.test(after),
					/\S/.test(before),
				)
			},
		},
	],
}

const markdown = (markdownLanguage.parser as MarkdownParser).configure(
	singleTilde,
)

// No two whitespace runs meet, so it can't backtrack badly
const DELIMITER = /^[ \t>]*(?:\|[ \t]*)?(?::?-+:?[ \t]*\|[ \t]*)+$/

// For the parser's eyes only, same length: it takes "\r" for content, and
// misses a table whose delimiter row has space after its last pipe
export function clean(line: string) {
	const out = line.endsWith('\r') ? `${line.slice(0, -1)} ` : line
	if (
		!/[ \t]$/.test(out) ||
		!out.includes('-') ||
		!out.includes('|') ||
		!DELIMITER.test(out)
	)
		return out
	const pipe = out.lastIndexOf('|')
	return `${out.slice(0, pipe)}${out.slice(pipe + 1)}|`
}

class Cleaned extends Parser {
	createParse(
		input: Input,
		fragments: readonly TreeFragment[],
		ranges: readonly { from: number; to: number }[],
	) {
		return markdown.startParse(
			{
				length: input.length,
				lineChunks: input.lineChunks,
				chunk: (from) => input.chunk(from).split('\n').map(clean).join('\n'),
				read: (from, to) => input.read(from, to),
			},
			fragments,
			ranges,
		)
	}
}

export const parser = new Cleaned()

// Not markdown(), which bundles the HTML, CSS and JavaScript languages
const language = new Language(markdownLanguage.data, parser, [], 'markdown')

export const markdownSupport = () => new LanguageSupport(language)

export type Heading = { level: number; text: string; pos: number }

const HEADING = /^(?:ATXHeading|SetextHeading)(\d)$/

export const headingLevel = (name: string) =>
	Number(HEADING.exec(name)?.[1] ?? 0)

// Every repeat stops at its own opening character, so each stays linear
const plain = (text: string) =>
	text
		.replace(
			/!?\[((?:\\.|[^[\]\\])*)\](?:\((?:[^()]|\([^()]*\))*\)|\[[^[\]]*\])/g,
			'$1',
		)
		.replace(/(\*\*|__|~~|`)(.+?)\1/g, '$2')
		.replace(/(^|\W)([*_])([^*_]+)\2(?!\w)/g, '$1$3')
		.replace(/\\([!-/:-@[-`{-~])/g, '$1')
		.trim()

export function headingsIn(
	tree: Tree,
	slice: (from: number, to: number) => string,
): Heading[] {
	const found: Heading[] = []
	tree.iterate({
		enter: (node) => {
			const level = headingLevel(node.name)
			if (!level) return
			const marks = node.node.getChildren('HeaderMark')
			let from = node.from
			let to = node.to
			if (node.name.startsWith('Setext')) {
				to = marks.at(-1)?.from ?? to
			} else {
				from = marks[0]?.to ?? from
				if (marks.length > 1) to = marks.at(-1)?.from ?? to
			}
			found.push({ level, text: plain(slice(from, to)), pos: node.from })
			return false
		},
	})
	return found
}

// Positions are offsets into `text`, which are the editor's positions too
export const headings = (text: string) =>
	headingsIn(parser.parse(text), (from, to) => text.slice(from, to))

export const inCode = (state: EditorState, pos: number) =>
	Boolean(
		within(
			syntaxTree(state).resolveInner(pos, -1),
			'FencedCode',
			'CodeBlock',
			'InlineCode',
		),
	)

export function within(node: SyntaxNode | null, ...names: string[]) {
	for (; node; node = node.parent) if (names.includes(node.name)) return node
	return null
}
