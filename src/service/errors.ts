const STATUS = {
	invalid_input: 400,
	not_found: 404,
	conflict: 409,
	name_taken: 409,
	not_empty: 409,
	in_use: 409,
	cycle: 400,
	too_deep: 400,
	too_large: 413,
	edit_no_match: 400,
	edit_not_unique: 400,
	forbidden: 403,
} as const

export type ErrorCode = keyof typeof STATUS

export class ServiceError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
		readonly details: Record<string, unknown> = {},
	) {
		super(message)
	}

	get status() {
		return STATUS[this.code]
	}

	toJSON() {
		return { error: this.code, message: this.message, ...this.details }
	}
}

export function fail(
	code: ErrorCode,
	message: string,
	details?: Record<string, unknown>,
): never {
	throw new ServiceError(code, message, details)
}

// "2 folders, 1 page and 1 archived page", leaving out what there is none of
export function tally(...counts: [number | undefined, string][]) {
	const parts = counts.flatMap(([n, noun]) =>
		n ? [`${n} ${noun}${n === 1 ? '' : 's'}`] : [],
	)
	const last = parts.pop()
	return parts.length ? `${parts.join(', ')} and ${last}` : last
}
