import type { Heading } from './parser'

export const slug = (text: string) =>
	text
		.toLowerCase()
		.replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
		.replaceAll(' ', '-')

// Repeats get "-1", "-2", as GitHub numbers them
export function anchorHeading(headings: Heading[], anchor: string) {
	let wanted = anchor.slice(1)
	try {
		wanted = decodeURIComponent(wanted)
	} catch {
		// A stray "%" is taken literally
	}
	const used = new Set<string>()
	return headings.find((heading) => {
		const base = slug(heading.text)
		let name = base
		for (let n = 1; used.has(name); n++) name = `${base}-${n}`
		used.add(name)
		return name === wanted
	})
}
