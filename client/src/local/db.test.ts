import { afterEach, expect, it, vi } from 'vitest'
import { database } from './db'
import { equal } from './equal'

afterEach(() => {
	vi.unstubAllGlobals()
	vi.restoreAllMocks()
})

type Request = Record<string, unknown> & {
	onsuccess?: () => void
	onerror?: () => void
}

// As much of IndexedDB as opening, reading and deleting take
function fake(held: { version: number; broken?: boolean }) {
	const deletions = vi.fn()
	const answer = (request: Request, error?: string) =>
		setTimeout(() => {
			if (error) {
				request.error = { name: error }
				request.onerror?.()
			} else request.onsuccess?.()
		})
	const transaction = () => {
		const tx = {
			objectStore: () => ({
				get: () => ({ result: undefined }),
				getAll: () => ({ result: [] }),
			}),
		} as { oncomplete?: () => void; objectStore: () => unknown }
		setTimeout(() => tx.oncomplete?.())
		return tx
	}
	vi.stubGlobal('indexedDB', {
		open: (_: string, version: number) => {
			const request: Request = { result: { close() {}, transaction } }
			answer(
				request,
				held.broken
					? 'UnknownError'
					: held.version > version
						? 'VersionError'
						: undefined,
			)
			return request
		},
		deleteDatabase: () => {
			deletions()
			held.version = 0
			const request: Request = {}
			answer(request)
			return request
		},
	})
	return deletions
}

it('deletes a database that could not be opened', async () => {
	vi.spyOn(console, 'warn').mockImplementation(() => {})
	const deletions = fake({ version: 1, broken: true })
	const storage = database()
	await storage.load()
	await storage.clear()
	expect(deletions).toHaveBeenCalled()
})

it('discards what a later version of the app stored', async () => {
	const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
	const deletions = fake({ version: 2 })
	expect(await database().load()).toEqual({ documents: [] })
	expect(deletions).toHaveBeenCalledTimes(1)
	expect(warned).not.toHaveBeenCalled()
})

it('compares only plain objects and arrays by their content', () => {
	expect(equal({ a: [1], b: undefined }, { a: [1] })).toBe(true)
	expect(equal(new Map([['a', 1]]), new Map([['a', 2]]))).toBe(false)
	expect(equal(new Date(0), new Date(1))).toBe(false)
	expect(equal([], {})).toBe(false)
})
