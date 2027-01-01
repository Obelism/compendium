// Where drafts are kept: a database of their own, so that nothing done to the
// copy touches unsent text. It is never deleted
import type { Draft, Tabs, Vault } from './drafts'

const NAME = 'knowledge-base-drafts'
const STORE = 'drafts'
const PATIENCE = 3000

const done = (tx: IDBTransaction) =>
	new Promise<void>((resolve, reject) => {
		tx.oncomplete = () => resolve()
		tx.onabort = tx.onerror = () => reject(tx.error)
	})

// A wedged database must not hold up the page
const within = <T>(work: Promise<T>) =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error('Timed out')), PATIENCE)
		work.then(resolve, reject).finally(() => clearTimeout(timer))
	})

export function draftVault(): Vault {
	let db: IDBDatabase | undefined
	let opening: Promise<IDBDatabase> | undefined

	const open = () =>
		(opening ??= within(
			new Promise<IDBDatabase>((resolve, reject) => {
				const request = indexedDB.open(NAME, 1)
				// A new version adds its step here, and keeps what is there
				request.onupgradeneeded = (event) => {
					if (event.oldVersion < 1) {
						request.result.createObjectStore(STORE, { keyPath: 'sid' })
					}
				}
				request.onsuccess = () => {
					db = request.result
					db.onversionchange = db.onclose = () => {
						db?.close()
						db = opening = undefined
					}
					resolve(db)
				}
				// Also one of a later app, rolled back since, which is left alone
				request.onerror = () => reject(request.error)
			}),
		).catch((error: unknown) => {
			opening = undefined
			throw error
		}))

	const transact = async <T>(
		mode: IDBTransactionMode,
		work: (store: IDBObjectStore) => T,
	) => {
		// Without an await when open, so a write begun on pagehide is under way
		const tx = (db ?? (await open())).transaction(STORE, mode, {
			durability: 'strict',
		})
		const result = work(tx.objectStore(STORE))
		await within(done(tx))
		return result
	}

	return {
		all: async () =>
			(await transact('readonly', (store) => store.getAll())).result as Draft[],
		write: (put, remove) =>
			transact('readwrite', (store) => {
				if (remove) store.delete(remove)
				if (put) store.put(put)
			}),
	}
}

// Let go by the browser when the tab closes or crashes
const lockedTabs = (locks: LockManager): Tabs => ({
	exclusive: async (work) => {
		await locks.request('kb-drafts', work)
	},
	held: async () =>
		((await locks.query()).held ?? []).map((lock) => lock.name ?? ''),
	hold: (name) =>
		new Promise((held) => {
			void locks.request(
				name,
				() => new Promise<void>((release) => held(release)),
			)
		}),
})

// Without Web Locks, as over plain http from another machine, a tab cannot tell
// whether a record is another's, so nothing is kept
const nothingKept = (): { vault: Vault; tabs: Tabs } => ({
	vault: {
		all: async () => [],
		write: () => Promise.reject(new Error('No Web Locks')),
	},
	tabs: {
		exclusive: (work) => work(),
		held: async () => [],
		hold: async () => () => {},
	},
})

export const browserKeeping = () =>
	navigator.locks
		? { vault: draftVault(), tabs: lockedTabs(navigator.locks) }
		: nothingKept()
