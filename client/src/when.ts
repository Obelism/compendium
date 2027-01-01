const midnight = (date: Date) =>
	new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()

// Rounded: a day around a clock change is not 24 hours
const daysAgo = (date: Date, now: Date) =>
	Math.round((midnight(now) - midnight(date)) / 86_400_000)

function day(iso: string, now: Date, options: Intl.DateTimeFormatOptions) {
	const date = new Date(iso)
	const ago = daysAgo(date, now)
	if (ago <= 0) return 'Today'
	if (ago === 1) return 'Yesterday'
	// Late December needs no year in January
	const recent = date.getFullYear() === now.getFullYear() || ago < 180
	return date.toLocaleDateString(undefined, {
		...options,
		...(!recent && { year: 'numeric' }),
	})
}

export const dayHeading = (iso: string, now = new Date()) =>
	day(iso, now, { weekday: 'long', day: 'numeric', month: 'long' })

export const shortDate = (iso: string, now = new Date()) =>
	day(iso, now, { day: 'numeric', month: 'short' })

export const time = (iso: string) =>
	new Date(iso).toLocaleTimeString(undefined, {
		hour: '2-digit',
		minute: '2-digit',
	})

/** The time for today, otherwise the day */
export const stamp = (iso: string, now = new Date()) =>
	daysAgo(new Date(iso), now) <= 0 ? time(iso) : shortDate(iso, now)

export function groupByDay<T extends { updated_at: string }>(items: T[]) {
	const groups = new Map<number, T[]>()
	for (const item of items) {
		const key = midnight(new Date(item.updated_at))
		groups.set(key, [...(groups.get(key) ?? []), item])
	}
	return [...groups.values()]
}
