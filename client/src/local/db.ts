// IndexedDB, where it works: anything that fails leaves the copy in memory only
import type { SyncDocument } from '../../../src/service/sync-types'
import type { Saved, Storage } from './engine'

const NAME = 'knowledge-base'
const PATIENCE = 3000

const done = (tx: IDBTransaction) =>
	new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve()
		tx.onabort = tx.onerror = () => reject(tx.error)
	})

// A blocked or wedged database must not hold up the page
const within = <T>(work: Promise<T>) =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Timed out')), PATIENCE)
		work.then(resolve, reject).finally(() => clearTimeout(timer))
	})

export function database(): Storage {
	let opening: Promise<IDBDatabase> | undefined
	let broken = false

	const request = () =>
		new Promise<IDBDatabase>((resolve, reject) => {
			const request = indexedDB.open(NAME, 1)
			request.onupgradeneeded = () => {
				request.result.createObjectStore('meta')
				request.result.createObjectStore('documents', { keyPath: 'id' })
			}
			request.onsuccess = () => {
				const db = request.result
				// Another tab is deleting it
				db.onversionchange = () => {
					db.close()
					opening = undefined
				}
				resolve(db)
			}
			request.onerror = () => reject(request.error)
		})

	const remove = () =>
		new Promise<void>((resolve, reject) => {
			const request = indexedDB.deleteDatabase(NAME)
			request.onsuccess = () => resolve()
			request.onerror = () => reject(request.error)
		})

	// A later version of the app, since rolled back, is discarded
	const open = () =>
		(opening ??= request().catch(async (error: DOMException) => {
			if (error?.name !== 'VersionError') throw error
			await remove()
			return request()
		}))

	async function attempt<T>(work: () => Promise<T>): Promise<T | undefined> {
		if (broken) return undefined
		try {
			return await within(work())
		} catch (error) {
			broken = true
			console.warn('No local storage, keeping the copy in memory', error)
			return undefined
		}
	}

	return {
		load: async () =>
			(await attempt(async () => {
				const tx = (await open()).transaction(['meta', 'documents'])
				const saved = tx.objectStore('meta').get('saved')
				const documents = tx.objectStore('documents').getAll()
				await done(tx)
				return {
					saved: saved.result as Saved | undefined,
					documents: documents.result as SyncDocument[],
				}
			})) ?? { documents: [] },

		write: async ({ saved, put, remove }) => {
			await attempt(async () => {
				const tx = (await open()).transaction(
					['meta', 'documents'],
					'readwrite',
				)
				if (saved) tx.objectStore('meta').put(saved, 'saved')
				const documents = tx.objectStore('documents')
				for (const row of put) documents.put(row)
				for (const id of remove) documents.delete(id)
				await done(tx)
			})
		},

		clear: async () => {
			try {
				const held = opening
				opening = undefined
				// One that never opened must still be deleted
				if (held) {
					const db = await within(held).catch(() => undefined)
					db?.close()
				}
				await within(remove())
			} catch (error) {
				broken = true
				console.warn('Could not delete the local copy', error)
			}
		},
	}
}
