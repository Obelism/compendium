const SLASH_ITEMS = [
	{ id: 'heading', label: 'Heading', hint: '##' },
	{ id: 'list', label: 'List', hint: '-' },
	{ id: 'checklist', label: 'Checklist', hint: '- [ ]' },
	{ id: 'table', label: 'Table', hint: '| |' },
	{ id: 'page', label: 'Link to a page', hint: '[[' },
	{ id: 'code', label: 'Code', hint: '```' },
] as const

export type SlashItem = (typeof SLASH_ITEMS)[number]

// Matches the start of any word: "li" finds List and Link to a page
export function filterSlash(query: string): SlashItem[] {
	const wanted = query.toLowerCase()
	return SLASH_ITEMS.filter(({ id, label }) => {
		const words = label.toLowerCase().split(' ')
		return (
			id.startsWith(wanted) ||
			words.some((_, i) => words.slice(i).join(' ').startsWith(wanted))
		)
	})
}
