import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Doc } from '../api'
import { draftVault } from './drafts-db'
import { keepDrafts, STORE_WITHIN, type Draft, type Tabs } from './drafts'
import { Store, type Backend } from './store'

beforeEach(() => vi.useFakeTimers())
afterEach(() => {
	vi.useRealTimers()
	vi.unstubAllGlobals()
})

const page = (id: string, body = 'one\ntwo\nthree') =>
	({
		id,
		title: 'T',
		version: 1,
		project: 'p',
		folderId: null,
		tags: [],
		properties: {},
		body,
	}) as unknown as Doc

// What every tab of a test shares
function world() {
	const server = new Map([['a', page('a')]])
	const disk = new Map<string, Draft>()
	const locks = new Map<string, object>()
	const log: string[] = []
	let offline = true
	let full = false
	let blocked = false
	// Versions the server no longer has
	const thinned = new Set<number>()

	const reached = () => {
		if (offline) throw new TypeError('offline')
	}
	const backend: Backend = {
		create: async ({ id, title, body }) => {
			reached()
			if (!server.has(id)) server.set(id, { ...page(id, body), title })
			return server.get(id) as Doc
		},
		patch: async (id, { base_version, write_id: _, ...patch }, user) => {
			log.push('send')
			reached()
			const held = server.get(id) as Doc
			if (base_version !== held.version) {
				throw new ApiError(409, 'conflict', 'Stale')
			}
			const next = {
				...held,
				...(patch as Partial<Doc>),
				version: held.version + 1,
				updated_by: user as string,
			}
			server.set(id, next)
			return next
		},
		get: async (id) => {
			reached()
			const held = server.get(id)
			if (!held) throw new ApiError(404, 'not_found', 'No page')
			return held
		},
		revision: async (id, version) => {
			if (thinned.has(version)) {
				throw new ApiError(404, 'not_found', 'Gone')
			}
			return server.get(id) as Doc
		},
		source: async () => 'web',
		move: async () => {
			throw new TypeError('offline')
		},
	}

	function tab(first = 'ann') {
		const me = {}
		let user = first
		const store = new Store(
			backend,
			() => {},
			() => user,
		)
		const tabs: Tabs = {
			exclusive: (work) => work(),
			held: async () => [...locks.keys()],
			hold: async (name) => {
				locks.set(name, me)
				return () => locks.delete(name)
			},
		}
		let dead = false
		const drafts = keepDrafts(
			store,
			{
				all: async () => structuredClone([...disk.values()]),
				write: async (put, remove) => {
					if (dead) return new Promise(() => {})
					if (full) throw new Error('QuotaExceededError')
					log.push(put ? 'store' : 'remove')
					if (remove) disk.delete(remove)
					if (put) disk.set(put.sid, structuredClone(put))
				},
			},
			tabs,
			{ blocked: () => blocked },
		)
		const signIn = (next: string) => {
			user = next
			return drafts.ownerChanged()
		}
		const close = () => {
			dead = true
			for (const session of store.all()) session.halt()
			for (const [name, held] of locks) if (held === me) locks.delete(name)
		}
		return { store, drafts, signIn, close }
	}

	return {
		server,
		disk,
		log,
		tab,
		online: () => (offline = false),
		offline: () => (offline = true),
		fill: () => (full = true),
		block: (on: boolean) => (blocked = on),
		thinned,
		backend,
	}
}

const wait = (ms = 60_000) => vi.advanceTimersByTimeAsync(ms)

const type = (
	{ store }: { store: Store },
	id: string,
	part: Partial<Doc>,
	doc = page(id),
) => {
	const session = store.get(id) ?? store.open(doc)
	session.attach()
	session.edit(part)
	return session
}

describe('text kept on the device', () => {
	it('is stored while typing, and gone once saved', async () => {
		const w = world()
		w.online()
		const tab = w.tab()
		const session = type(tab, 'a', { body: 'typed' })
		await wait(STORE_WITHIN)
		expect([...w.disk.values()].map((d) => d.draft.body)).toEqual(['typed'])
		expect(session.onDevice).toBe(true)
		expect(tab.store.atRisk()).toBe(false)
		await wait()
		expect(w.disk.size).toBe(0)
		expect(w.server.get('a')?.body).toBe('typed')
	})

	it('holds a write before it is sent', async () => {
		const w = world()
		w.online()
		const session = type(w.tab(), 'a', { body: 'typed' })
		void session.flush()
		expect(w.log.slice(0, 2)).toEqual(['store', 'send'])
	})

	it('is sent by the next tab, without the page being opened', async () => {
		const w = world()
		const first = w.tab()
		type(first, 'a', { body: 'typed offline' })
		await wait()
		first.close()
		w.online()
		const next = w.tab()
		await next.drafts.restore()
		await wait()
		expect(w.server.get('a')?.body).toBe('typed offline')
		expect(w.disk.size).toBe(0)
	})

	it('makes a new page once, under the id it had', async () => {
		const w = world()
		const first = w.tab()
		const made = first.store.draft('new-1', () => ({ ...page(''), body: '' }))
		made.attach()
		made.edit({ title: 'New', body: 'text' })
		await wait()
		const id = made.pageId
		first.close()
		const next = w.tab()
		await next.drafts.restore()
		// Found by the key it had, and by the id it will have
		expect(next.store.get('new-1')?.state.draft.body).toBe('text')
		expect(next.store.get(id)).toBe(next.store.get('new-1'))
		w.online()
		await wait()
		expect(w.server.get(id)?.body).toBe('text')
		expect(w.server.size).toBe(2)
		expect(w.disk.size).toBe(0)
	})

	it('is left to the tab that has it', async () => {
		const w = world()
		const first = w.tab()
		type(first, 'a', { body: 'typed' })
		await wait()
		const second = w.tab()
		await second.drafts.restore()
		expect(second.store.all()).toEqual([])
		first.close()
		await second.drafts.restore()
		expect(second.store.get('a')?.state.draft.body).toBe('typed')
	})

	it('keeps two tabs on one page apart, and takes them up in turn', async () => {
		const w = world()
		const [first, second] = [w.tab(), w.tab()]
		type(first, 'a', { body: 'ONE\ntwo\nthree' })
		await wait(STORE_WITHIN)
		type(second, 'a', { body: 'one\ntwo\nTHREE' })
		await wait()
		expect([...w.disk.values()].map((d) => d.draft.body).sort()).toEqual([
			'ONE\ntwo\nthree',
			'one\ntwo\nTHREE',
		])
		first.close()
		second.close()
		w.online()
		const next = w.tab()
		await next.drafts.restore()
		expect(next.store.all()).toHaveLength(1)
		await wait()
		await next.drafts.restore()
		await wait()
		expect(w.server.get('a')?.body).toBe('ONE\ntwo\nTHREE')
		expect(w.disk.size).toBe(0)
	})

	it('is not sent as someone else, and waits for its owner', async () => {
		const w = world()
		const ann = w.tab('ann')
		type(ann, 'a', { body: 'by ann' })
		await wait()
		ann.close()
		const bob = w.tab('bob')
		await bob.drafts.restore()
		expect(bob.store.all()).toEqual([])
		expect(bob.drafts.othersKept()).toBe(true)
		expect(await bob.drafts.unsent('bob')).toBe(0)
		// Bob signing out deletes nothing of hers
		await bob.drafts.forget('bob')
		expect(w.disk.size).toBe(1)
		bob.close()
		w.online()
		const back = w.tab('ann')
		await back.drafts.restore()
		await wait()
		expect(w.server.get('a')?.updated_by).toBe('ann')
		expect(w.server.get('a')?.body).toBe('by ann')
	})

	it('leaves the page when someone else signs in, and comes back', async () => {
		const w = world()
		const tab = w.tab('ann')
		type(tab, 'a', { body: 'by ann' })
		// Not stored yet
		await tab.signIn('bob')
		expect(tab.store.all()).toEqual([])
		expect(tab.drafts.othersKept()).toBe(true)
		expect(w.disk.size).toBe(1)
		await tab.signIn('ann')
		expect(tab.drafts.othersKept()).toBe(false)
		expect(tab.store.get('a')?.state.draft.body).toBe('by ann')
	})

	it('stays on the page for another only while the device lacks it', async () => {
		const w = world()
		w.fill()
		const tab = w.tab('ann')
		type(tab, 'a', { body: 'by ann' })
		await tab.signIn('bob')
		expect(tab.store.get('a')?.heldFrom('bob')).toBe(true)
	})

	it('asks, rather than bring back what may have been deleted', async () => {
		const w = world()
		w.online()
		const phone = w.tab()
		// The save lands, and the app dies before hearing of it
		const patch = w.backend.patch
		w.backend.patch = async (id, body, user) => {
			await patch(id, body, user)
			return new Promise(() => {})
		}
		type(phone, 'a', { body: 'one\ntwo\nthree\nmore' })
		await wait()
		phone.close()
		w.backend.patch = patch
		// Deleted elsewhere, and the save in between thinned out
		w.server.set('a', { ...page('a'), version: 3 })
		w.thinned.add(2)
		const next = w.tab()
		await next.drafts.restore()
		await wait()
		expect(next.store.get('a')?.state.phase).toBe('conflict')
		expect(w.server.get('a')?.body).toBe('one\ntwo\nthree')
	})

	it('saves over what a closed tab may still have on the way', async () => {
		const w = world()
		w.online()
		const first = w.tab()
		const patch = w.backend.patch
		let late: (() => Promise<unknown>) | undefined
		w.backend.patch = (id, body, user) => {
			late = () => patch(id, body, user)
			return new Promise(() => {})
		}
		type(first, 'a', { body: 'on the way' })
		await wait()
		first.close()
		w.backend.patch = patch
		// Undone before it is looked up
		const [record] = w.disk.values()
		;(record as Draft).draft = (record as Draft).saved
		const next = w.tab()
		await next.drafts.restore()
		await wait()
		expect(w.server.get('a')?.version).toBe(2)
		await expect(late?.()).rejects.toThrow('Stale')
		expect(w.server.get('a')?.body).toBe('one\ntwo\nthree')
		expect(w.disk.size).toBe(0)
	})

	it('is not called stored while nothing may be written', async () => {
		const w = world()
		const tab = w.tab()
		w.block(true)
		const session = type(tab, 'a', { body: 'typed' })
		await wait()
		expect(w.disk.size).toBe(0)
		expect(session.onDevice).toBe(false)
		w.block(false)
		await tab.drafts.flush()
		expect(w.disk.size).toBe(1)
		expect(session.onDevice).toBe(true)
	})

	it('goes on signing out, from every tab, and is then not sent', async () => {
		const w = world()
		w.server.set('b', page('b'))
		const closed = w.tab()
		type(closed, 'b', { body: 'left behind' })
		await wait()
		closed.close()
		const tab = w.tab()
		type(tab, 'a', { body: 'here' })
		await wait()
		expect(await tab.drafts.unsent('ann')).toBe(2)
		await tab.drafts.forget('ann')
		expect(w.disk.size).toBe(0)
		expect(tab.store.all()).toEqual([])
		w.online()
		await wait()
		expect(w.server.get('a')?.version).toBe(1)
	})

	it('stays in memory, and at risk, when the device is full', async () => {
		const w = world()
		w.fill()
		const tab = w.tab()
		const session = type(tab, 'a', { body: 'typed' })
		await wait()
		expect(session.onDevice).toBe(false)
		expect(tab.store.atRisk()).toBe(true)
		w.online()
		session.retryNow()
		await wait()
		expect(w.server.get('a')?.body).toBe('typed')
	})

	it('stays small however often the tab is hidden offline', async () => {
		const w = world()
		const tab = w.tab()
		const session = type(tab, 'a', { body: 'typed' })
		for (let hide = 0; hide < 30; hide++) {
			session.edit({ body: `typed ${hide}` })
			await wait()
			session.leave()
			await wait()
		}
		expect([...w.disk.values()][0]?.unanswered.length).toBeLessThanOrEqual(10)
		expect(w.log.filter((entry) => entry === 'send').length).toBeLessThan(400)
		tab.close()
		w.online()
		const next = w.tab()
		await next.drafts.restore()
		await wait()
		expect(w.server.get('a')?.body).toBe('typed 29')
		expect(w.disk.size).toBe(0)
	})

	it('looks again for a page whose create may still be arriving', async () => {
		const w = world()
		const first = w.tab()
		const made = first.store.draft('new-1', () => ({
			...page(''),
			title: '',
			body: '',
		}))
		made.attach()
		made.edit({ body: 'removed again' })
		await wait()
		// Sent without an answer, and everything typed then removed
		made.edit({ body: '' })
		await wait()
		const id = made.pageId
		first.close()
		w.online()
		await w.tab().drafts.restore()
		await wait(1000)
		w.server.set(id, page(id, 'removed again'))
		await wait()
		expect(w.server.get(id)?.body).toBe('')
		expect(w.disk.size).toBe(0)
	})

	it('creates with a fresh token after a reload', async () => {
		const w = world()
		const first = w.tab()
		const made = first.store.draft('new-1', () => ({ ...page(''), body: '' }))
		made.attach()
		made.edit({ title: 'New' })
		await wait()
		const token = () => [...w.disk.values()][0]?.newPage.write_id
		const before = token()
		first.close()
		await w.tab().drafts.restore()
		await wait()
		expect(token()).not.toBe(before)
	})

	it('leaves a record of another version of the app alone', async () => {
		const w = world()
		const record = { sid: 'x', v: 2, at: '' } as Draft
		w.disk.set('x', record)
		await w.tab().drafts.restore()
		expect(w.disk.get('x')).toEqual(record)
	})
})

// As much of IndexedDB as the vault takes
function fakeDatabase(version: number) {
	const created: string[] = []
	const deleted = vi.fn()
	vi.stubGlobal('indexedDB', {
		deleteDatabase: deleted,
		open: (_: string, wanted: number) => {
			const request: Record<string, unknown> & {
				onupgradeneeded?: (event: { oldVersion: number }) => void
				onsuccess?: () => void
				onerror?: () => void
			} = {}
			setTimeout(() => {
				if (version > wanted) {
					request.error = { name: 'VersionError' }
					return request.onerror?.()
				}
				request.result = {
					createObjectStore: (name: string) => created.push(name),
					transaction: () => {
						const tx: { oncomplete?: () => void; objectStore: () => object } = {
							objectStore: () => ({ getAll: () => ({ result: [] }) }),
						}
						setTimeout(() => tx.oncomplete?.())
						return tx
					},
					close: () => {},
				}
				if (version < wanted) {
					request.onupgradeneeded?.({ oldVersion: version })
				}
				request.onsuccess?.()
			})
			return request
		},
	})
	return { created, deleted }
}

describe('the database of unsent text', () => {
	it('is made the first time, and kept after that', async () => {
		for (const [version, made] of [
			[0, ['drafts']],
			[1, []],
		] as const) {
			const { created } = fakeDatabase(version)
			const all = draftVault().all()
			await wait(10)
			expect(await all).toEqual([])
			expect(created).toEqual(made)
		}
	})

	it('of a later version is never deleted', async () => {
		const { deleted } = fakeDatabase(2)
		const failed = expect(draftVault().all()).rejects.toMatchObject({
			name: 'VersionError',
		})
		await wait(10)
		await failed
		expect(deleted).not.toHaveBeenCalled()
	})
})
