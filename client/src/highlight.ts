export type Part = { text: string; match: boolean }

const words = (text: string) =>
	text
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.match(/[\p{L}\p{N}]+/gu) ?? []

const withoutMarks = (text: string) =>
	text.replace(/\*\*|`|(^|[\s…])#{1,6} /g, '$1')

// One pass: `[text](url)` becomes `text`, also when the snippet cuts it off
function withoutLinks(text: string, isMatch: (text: string) => boolean) {
	const out: string[] = []
	const open: { at: number; nested: boolean }[] = []
	const url = /[^\s…()]*(?:\([^\s…()]*\)[^\s…()]*)*(?:\s+"[^"…\n]*")?\)?/y
	for (let i = 0; i < text.length; i++) {
		const char = text.charAt(i)
		if (char === '[') {
			const parent = open.at(-1)
			if (parent) parent.nested = true
			open.push({ at: out.length, nested: false })
		} else if (char === ']') {
			const start = open.pop()
			if (
				text[i + 1] === '(' &&
				// Else a marked word that the page follows with brackets
				!(start && !start.nested && isMatch(out.slice(start.at + 1).join('')))
			) {
				if (start) {
					out[start.at] = ''
					if (out[start.at - 1] === '!') out[start.at - 1] = ''
				}
				url.lastIndex = i + 2
				url.exec(text)
				i = url.lastIndex - 1
				continue
			}
		}
		out.push(char)
	}
	// Cut off inside the link text
	const last = open.at(-1)
	if (last && text.endsWith('…')) out[last.at] = ''
	return out.join('')
}

const listMarker = /^(…?)\s*(?:[-+*]|\d{1,9}[.)])\s+(?:\[[ xX]\]\s+)?/

// The server marks matches as [word], which page text may also contain
export function highlight(snippet: string, query: string): Part[] {
	const terms = words(query)
	const isMatch = (text: string) => {
		const found = words(text)
		return (
			found.length > 0 &&
			found.every((word) => terms.some((term) => word.startsWith(term)))
		)
	}
	const parts: Part[] = []
	const add = (text: string, match: boolean) => {
		const last = parts.at(-1)
		if (!text) return
		if (last && !match && !last.match) last.text += text
		else parts.push({ text, match })
	}
	withoutLinks(withoutMarks(snippet).replace(listMarker, '$1'), isMatch)
		.split(/\[([^[\]]*)\]/)
		.forEach((piece, index) => {
			if (index % 2 === 0) add(piece, false)
			else if (isMatch(piece)) add(piece, true)
			else add(`[${piece}]`, false)
		})
	return parts
}
