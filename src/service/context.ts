export { nameKey, newId } from './shared'

export type Context = {
	db: D1Database
	author: string
	source: 'web' | 'mcp'
}

export const now = () => new Date().toISOString()

export const byteLength = (text: string) =>
	new TextEncoder().encode(text).length

const violation = (error: unknown, kind: string) =>
	error instanceof Error && error.message.includes(`${kind} constraint`)

export const isUniqueViolation = (error: unknown) => violation(error, 'UNIQUE')

export const isForeignKeyViolation = (error: unknown) =>
	violation(error, 'FOREIGN KEY')
