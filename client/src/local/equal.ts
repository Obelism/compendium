const plain = (value: object) => {
	const prototype = Object.getPrototypeOf(value)
	return prototype === Object.prototype || prototype === null
}

// Of plain data, where an absent key and an undefined one are alike. Anything
// else is compared by identity
export function equal(a: unknown, b: unknown): boolean {
	if (a === b) return true
	if (
		typeof a !== 'object' ||
		typeof b !== 'object' ||
		a === null ||
		b === null
	) {
		return false
	}
	if (Array.isArray(a) || Array.isArray(b)) {
		if (!Array.isArray(a) || !Array.isArray(b)) return false
		return a.length === b.length && a.every((item, i) => equal(item, b[i]))
	}
	if (!plain(a) || !plain(b)) return false
	const left = a as Record<string, unknown>
	const right = b as Record<string, unknown>
	const keys = new Set([...Object.keys(left), ...Object.keys(right)])
	return [...keys].every((key) => equal(left[key], right[key]))
}
