export type Change = {
	// Absent while it is still being typed here
	version?: number
	author: string
	source: string
	created_at: string
}

const sameAuthor = (a: Change, b: Change) =>
	a.source === 'mcp'
		? b.source === 'mcp'
		: b.source !== 'mcp' && a.author === b.author

const sameDay = (a: Change, b: Change) =>
	new Date(a.created_at).toDateString() ===
	new Date(b.created_at).toDateString()

/** Newest first. A run by one author on one day shows as its newest change. */
export function collapse<T extends Change>(changes: T[]) {
	return changes.filter((change, i) => {
		const newer = changes[i - 1]
		return (
			!newer ||
			// The creation stays apart from the edits after it
			change.version === 1 ||
			!sameAuthor(newer, change) ||
			!sameDay(newer, change)
		)
	})
}
