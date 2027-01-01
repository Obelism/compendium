// The server's search over the local copy: every word as a beginning, all of
// them somewhere in the page. No DOM: the worker tests compare the two
import { searchText, type Field } from '../../../src/service/fields'
import * as L from '../../../src/service/limits'
import { compareText, queryWords } from '../../../src/service/shared'
import type { SyncDocument } from '../../../src/service/sync-types'
import type { Copy } from './types'
import { placeOf, reachable } from './views'

// Without case, and without accents on Latin, Greek and Cyrillic letters. Other
// marks, as in が, stay
const fold = (text: string) =>
	text
		.toLowerCase()
		.normalize('NFD')
		.replace(/[\u0300-\u036f]/g, '')
		.normalize('NFC')

const words = (text: string) => fold(text).match(/[\p{L}\p{N}]+/gu) ?? []

// Of the title, tags, properties and body
const WEIGHTS = [10, 5, 2, 1]
const SNIPPET_WORDS = 16
const NONE: Field[] = []

const columns = (row: SyncDocument, fields: Field[]) =>
	[
		row.title,
		row.tags.join(' '),
		searchText(fields, row.properties),
		row.body,
	] as const

// Each column's words, each after a space, so ` word` finds a beginning
const cache = new WeakMap<SyncDocument, { fields: Field[]; folded: string[] }>()

function foldedOf(row: SyncDocument, fields: Field[]) {
	const held = cache.get(row)
	if (held?.fields === fields) return held.folded
	const folded = columns(row, fields).map((text) => ` ${words(text).join(' ')}`)
	cache.set(row, { fields, folded })
	return folded
}

// Some words around the first match, matches marked [so]
function excerpt(text: string, wanted: string[]) {
	const found = [...text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)]
	const hit = (match: RegExpExecArray) => {
		const word = fold(match[0])
		return wanted.some((start) => word.startsWith(start))
	}
	const first = found.findIndex(hit)
	const from = Math.max(0, Math.min(first - 4, found.length - SNIPPET_WORDS))
	const shown = found.slice(from, from + SNIPPET_WORDS)
	let at = from ? (shown[0]?.index ?? 0) : 0
	let out = from ? '…' : ''
	for (const match of shown.filter(hit)) {
		out += `${text.slice(at, match.index)}[${match[0]}]`
		at = match.index + match[0].length
	}
	const last = shown.at(-1)
	out +=
		last && from + shown.length < found.length
			? `${text.slice(at, last.index + last[0].length)}…`
			: text.slice(at)
	return { matched: first >= 0, text: out }
}

// From the body, else the properties, else the tags
function snippet(row: SyncDocument, fields: Field[], wanted: string[]) {
	const [, tags, props, body] = columns(row, fields)
	const inBody = excerpt(body, wanted)
	if (inBody.matched) return inBody.text
	const other = [props, tags]
		.map((text) => excerpt(text, wanted))
		.find((found) => found.matched)
	return (other ?? inBody).text
}

export function search(
	copy: Copy,
	text: string,
	{
		project,
		limit = L.SEARCH_DEFAULT,
	}: { project?: string; limit?: number } = {},
) {
	const wanted = queryWords(text).flatMap(words)
	const typed = ` ${words(text).join(' ')}`
	const within = project ? reachable(copy, project) : undefined
	const slugs = new Map(copy.projects.map((p) => [p.id, p.slug]))
	const collections = new Map(copy.collections.map((c) => [c.id, c.fields]))
	const matches = []
	for (const row of wanted.length ? copy.documents.values() : []) {
		const slug = slugs.get(row.project_id)
		if (!slug || row.archived_at) continue
		if (within && !within.has(row.project_id)) continue
		const fields =
			(row.collection_id && collections.get(row.collection_id)) || NONE
		const folded = foldedOf(row, fields)
		const has = (column: number, word: string) =>
			folded[column]?.includes(` ${word}`)
		let score = 0
		const all = wanted.every((word) => {
			let found = false
			WEIGHTS.forEach((weight, column) => {
				if (!has(column, word)) return
				found = true
				score += weight
			})
			return found
		})
		if (!all) continue
		const exact = Number(folded[0] === typed)
		const inTitle = wanted.filter((word) => has(0, word)).length
		matches.push({ row, slug, fields, exact, inTitle, score })
	}
	matches.sort(
		(a, b) =>
			b.exact - a.exact ||
			b.inTitle - a.inTitle ||
			b.score - a.score ||
			compareText(b.row.updated_at, a.row.updated_at),
	)
	return {
		results: matches.slice(0, limit).map(({ row, slug, fields }) => ({
			id: row.id,
			title: row.title,
			version: row.version,
			project: slug,
			...placeOf(copy, row),
			updated_at: row.updated_at,
			snippet: snippet(row, fields, wanted),
		})),
		truncated: matches.length > limit,
	}
}
