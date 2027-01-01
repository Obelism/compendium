import { fail } from './errors'

export const encodeCursor = (value: unknown[]) =>
	btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(value))))

export function decodeCursor(cursor: string): unknown[] {
	try {
		const bytes = Uint8Array.from(atob(cursor), (c) => c.charCodeAt(0))
		const value: unknown = JSON.parse(new TextDecoder().decode(bytes))
		if (Array.isArray(value)) return value
	} catch {
		// reported below
	}
	return fail('invalid_input', 'Invalid cursor')
}
