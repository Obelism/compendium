// Shared with the web client: no imports
export const SHARED_SLUG = 'shared'

export const nameKey = (name: string) => name.normalize('NFC').toLowerCase()

// SQLite's text order: by code point, which `<` on strings is not
export function compareText(a: string, b: string): number {
	let i = 0
	while (i < a.length && a.charCodeAt(i) === b.charCodeAt(i)) i++
	// A shared high surrogate is fine: the low halves then order alike
	return (a.codePointAt(i) ?? -1) - (b.codePointAt(i) ?? -1)
}

const asciiLower = (text: string) =>
	text.replace(/[A-Z]/g, (letter) => letter.toLowerCase())

// COLLATE NOCASE folds ASCII only
export const compareNocase = (a: string, b: string) =>
	compareText(asciiLower(a), asciiLower(b))

// The words of a search, which every page found must have
export const queryWords = (text: string) =>
	(text.match(/[\p{L}\p{N}\p{M}]+/gu) ?? []).slice(0, 32)

export const isUrl = (value: string) =>
	/^(https?:\/\/|mailto:)\S+$/i.test(value)

export const ID_LENGTH = 12
// Of a write token, which a client may make to recognise its own save
export const TOKEN_LENGTH = 16

const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz'

// Rejection sampling keeps the 36 symbols uniform
export function newId(length = ID_LENGTH): string {
	let id = ''
	while (id.length < length) {
		for (const byte of crypto.getRandomValues(new Uint8Array(length))) {
			if (byte < 252 && id.length < length) id += ALPHABET[byte % 36]
		}
	}
	return id
}

// For records keyed by user-chosen names: "constructor" is not a value
export const own = <T>(
	record: Record<string, T> | undefined,
	key: string,
): T | undefined =>
	record && Object.hasOwn(record, key) ? record[key] : undefined
