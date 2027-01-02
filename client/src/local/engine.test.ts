import { describe, expect, it, vi } from 'vitest'
import type {
	Logo,
	SyncDocument,
	SyncFolder,
	SyncSnapshot,
} from '../../../src/service/sync-types'
import { database } from './db'
import {
	LocalCopy,
	type Owner,
	type Remote,
	type Saved,
	type Storage,
} from './engine'
import type { Doc } from './types'

const row = (id: string, version = 1, part: Partial<SyncDocument> = {}) => ({
	id,
	project_id: 'p1',
	folder_id: null,
	collection_id: null,
	title: `${id} v${version}`,
	body: '',
	properties: {},
	tags: [],
	version,
	created_by: 'a',
	updated_by: 'a',
	created_at: '2026-01-01',
	updated_at: '2026-01-01',
	archived_at: null,
	source: 'web' as const,
	stamp: `s${version}`,
	write_id: null,
	...part,
})

const folder = (id: string): SyncFolder => ({
	id,
	project_id: 'p1',
	parent_id: null,
	name: id,
	description: '',
	position: 0,
	created_at: '',
	updated_at: '',
})

const answer = (doc: SyncDocument) =>
	({
		id: doc.id,
		title: doc.title,
		version: doc.version,
		project: 'slug',
		folder: null,
		folderId: null,
		collection: null,
		tags: [],
		updated_by: 'a',
		updated_at: '2026-01-02',
		archived_at: null,
		body: 'written here',
	}) satisfies Doc

function server() {
	const state = {
		owner: { user: 'a', instance: 'i', auth: 'access' } as Owner,
		folders: [] as SyncFolder[],
		logo: null as Logo | null,
		rows: new Map<string, SyncDocument>(),
		asked: [] as string[][],
		// Held back until the test lets it go
		gate: undefined as Promise<void> | undefined,
	}
	const digest = () =>
		JSON.stringify([state.folders, state.logo, [...state.rows.values()]])
	const remote: Remote = {
		me: async () => state.owner,
		snapshot: async (known) => {
			const snapshot: SyncSnapshot =
				known === digest()
					? { unchanged: true, digest: known }
					: {
							digest: digest(),
							projects: [
								{
									id: 'p1',
									slug: 'slug',
									name: 'P',
									description: '',
									status: 'active',
									parent_id: null,
									created_at: '',
									updated_at: '',
								},
							],
							folders: [...state.folders],
							collections: [],
							logo: state.logo && { ...state.logo },
							documents: [...state.rows.values()].map((d) => [
								d.id,
								d.version,
								d.stamp,
							]),
						}
			return snapshot
		},
		documents: async (ids) => {
			state.asked.push(ids)
			await state.gate
			const found = ids.flatMap((id) => state.rows.get(id) ?? [])
			// As many as "fit"
			return {
				documents: found.slice(0, 2),
				pending: found.slice(2).map((d) => d.id),
			}
		},
	}
	return { state, remote }
}

function memory() {
	const held = {
		saved: undefined as Saved | undefined,
		documents: new Map<string, SyncDocument>(),
		writes: 0,
	}
	const storage: Storage = {
		load: async () => ({
			saved: held.saved,
			documents: [...held.documents.values()],
		}),
		write: async ({ saved, put, remove }) => {
			held.writes++
			held.saved = saved ?? held.saved
			for (const doc of put) held.documents.set(doc.id, doc)
			for (const id of remove) held.documents.delete(id)
		},
		clear: async () => {
			held.saved = undefined
			held.documents.clear()
		},
	}
	return { held, storage }
}

const titles = (copy: LocalCopy) =>
	[...(copy.state.copy?.documents.values() ?? [])].map((d) => d.title).sort()

async function synced(ids = ['a', 'b', 'c']) {
	const { state, remote } = server()
	const { held, storage } = memory()
	for (const id of ids) state.rows.set(id, row(id))
	const local = new LocalCopy(remote, storage)
	await local.sync()
	return { state, remote, held, storage, local }
}

describe('the local copy', () => {
	it('fetches everything once, and changes nothing when nothing did', async () => {
		const { local, held, state } = await synced()
		expect(titles(local)).toEqual(['a v1', 'b v1', 'c v1'])
		expect(held.documents.size).toBe(3)
		const copy = local.state.copy
		const { writes } = held
		state.asked.length = 0
		await local.sync()
		expect(local.state.copy).toBe(copy)
		expect(held.writes).toBe(writes)
		expect(state.asked).toEqual([])
	})

	it('shows structure and documents only together', async () => {
		const { local, state } = await synced()
		const seen: string[] = []
		local.subscribe(() => {
			const copy = local.state.copy
			for (const d of copy?.documents.values() ?? []) {
				if (d.folder_id && !copy?.folders.some((f) => f.id === d.folder_id)) {
					seen.push(d.id)
				}
			}
		})
		state.folders.push(folder('f'))
		state.rows.set('a', row('a', 2, { folder_id: 'f' }))
		await local.sync()
		state.folders = []
		state.rows.set('a', row('a', 3))
		await local.sync()
		expect(seen).toEqual([])
	})

	it('removes what is gone, and takes a reused version number', async () => {
		const { local, state, held } = await synced()
		state.rows.delete('b')
		state.rows.set('a', row('a', 1, { title: 'restored', stamp: 'other' }))
		await local.sync()
		expect(titles(local)).toEqual(['c v1', 'restored'])
		expect([...held.documents.keys()].sort()).toEqual(['a', 'c'])
	})

	it('heals rows another tab left older, when nothing changed', async () => {
		const { remote, held, storage, state } = await synced()
		held.documents.set('a', row('a', 0))
		held.documents.delete('b')
		state.asked.length = 0
		const local = new LocalCopy(remote, storage)
		await local.load()
		await local.sync()
		expect(state.asked[0]).toEqual(['a', 'b'])
		expect(titles(local)).toEqual(['a v1', 'b v1', 'c v1'])
		expect(held.documents.get('a')?.version).toBe(1)
	})

	it('shows what is held before any request, and discards another schema', async () => {
		const { remote, held, storage } = await synced()
		const local = new LocalCopy(remote, storage)
		await local.load()
		expect(titles(local)).toHaveLength(3)
		held.saved = { ...(held.saved as Saved), schema: 0 }
		const next = new LocalCopy(remote, storage)
		await next.load()
		expect(next.state.copy).toBeUndefined()
		expect(held.documents.size).toBe(0)
	})

	it('holds the logo, and copies stored without one still load', async () => {
		const { state, remote, held, storage, local } = await synced()
		expect(local.state.copy?.logo).toBeNull()
		const logo = { light: 'data:image/png;base64,AAAA', dark: null }

		state.logo = logo
		const before = local.state.copy
		await local.sync()
		expect(local.state.copy).not.toBe(before)
		expect(local.state.copy?.logo).toEqual(logo)
		expect(local.state.copy?.projects).toBe(before?.projects)
		expect(held.saved?.logo).toEqual(logo)

		const shown = local.state.copy
		await local.sync()
		expect(local.state.copy).toBe(shown)
		expect(held.saved?.logo).toEqual(logo)

		const next = new LocalCopy(remote, storage)
		await next.load()
		expect(next.state.copy?.logo).toEqual(logo)

		const { logo: _, ...old } = held.saved as Saved
		held.saved = old
		const earlier = new LocalCopy(remote, storage)
		await earlier.load()
		expect(titles(earlier)).toHaveLength(3)
		expect(earlier.state.copy?.logo).toBeNull()
		await earlier.sync()
		expect(earlier.state.copy?.logo).toEqual(logo)
	})

	it('clears another user’s copy as soon as it knows', async () => {
		const { remote, storage, state } = await synced()
		state.owner = { ...state.owner, user: 'b' }
		const local = new LocalCopy(remote, storage)
		await local.load()
		const shown: (string | undefined)[] = []
		local.subscribe(() => {
			if (local.state.copy) shown.push(local.state.owner?.user)
		})
		await local.sync()
		expect(shown).not.toContain('a')
		expect(local.state.owner?.user).toBe('b')
		expect(titles(local)).toHaveLength(3)
	})

	it('shows an own write at once, and fetches the row itself later', async () => {
		const { local, state, held } = await synced()
		local.put(answer(row('a', 2)))
		expect(titles(local)).toContain('a v2')
		expect(held.documents.get('a')?.stamp).toBe('')
		state.rows.set('a', row('a', 2))
		await local.sync()
		expect(held.documents.get('a')?.stamp).toBe('s2')
		// An older answer changes nothing
		local.put(answer(row('a', 1)))
		expect(titles(local)).toContain('a v2')
	})

	it('keeps what was written while a sync ran', async () => {
		const { local, state } = await synced()
		state.rows.set('b', row('b', 2))
		let open = () => {}
		state.gate = new Promise((resolve) => (open = resolve))
		const running = local.sync()
		await vi.waitFor(() => expect(state.asked).toHaveLength(3))
		local.put(answer(row('a', 5)))
		local.put(answer(row('new', 1)))
		open()
		await running
		expect(titles(local)).toEqual(['a v5', 'b v2', 'c v1', 'new v1'])
	})

	it('runs once more for calls made during a sync', async () => {
		const { local, state } = await synced()
		state.rows.set('a', row('a', 2))
		let open = () => {}
		state.gate = new Promise((resolve) => (open = resolve))
		const first = local.sync()
		await vi.waitFor(() => expect(state.asked).toHaveLength(3))
		state.rows.set('b', row('b', 2))
		const second = local.sync()
		expect(local.sync()).toBe(second)
		open()
		await first
		await second
		expect(titles(local)).toEqual(['a v2', 'b v2', 'c v1'])
	})

	it('keeps the copy when a sync fails, and writes nothing once forgotten', async () => {
		const { local, remote, state, held } = await synced()
		const { snapshot } = remote
		remote.snapshot = async () => {
			throw new Error('offline')
		}
		await local.sync()
		expect(local.state.error).toBe('offline')
		expect(titles(local)).toHaveLength(3)
		remote.snapshot = snapshot
		state.rows.set('a', row('a', 2))
		let open = () => {}
		state.gate = new Promise((resolve) => (open = resolve))
		const running = local.sync()
		await local.forget()
		open()
		await running
		local.put(answer(row('a', 3)))
		expect(local.state.copy).toBeUndefined()
		expect(held.documents.size).toBe(0)
	})

	it('stays in memory where there is no database', async () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {})
		vi.stubGlobal('indexedDB', {
			open: () => {
				throw new Error('refused')
			},
			deleteDatabase: () => {
				throw new Error('refused')
			},
		})
		const { remote, state } = server()
		state.rows.set('a', row('a'))
		const local = new LocalCopy(remote, database())
		await local.load()
		await local.sync()
		expect(titles(local)).toEqual(['a v1'])
		expect(local.state.error).toBe('')
		vi.unstubAllGlobals()
	})

	it('tells nobody about a sync that changed nothing', async () => {
		const { local, state } = await synced()
		let told = 0
		local.subscribe(() => told++)
		state.owner = { ...state.owner }
		await local.sync()
		expect(told).toBe(0)
		// A change to a row leaves the structure the same objects
		const { folders, projects } = local.state.copy ?? {}
		state.rows.set('a', row('a', 2))
		await local.sync()
		expect(told).toBe(1)
		expect(local.state.copy?.folders).toBe(folders)
		expect(local.state.copy?.projects).toBe(projects)
	})

	it('says it is failing only the second time, until a sync succeeds', async () => {
		const { local, remote } = await synced()
		const { me } = remote
		remote.me = async () => {
			throw new Error('offline')
		}
		await local.sync()
		expect(local.state.failing).toBe(false)
		await local.sync()
		expect(local.state.failing).toBe(true)
		remote.me = me
		await local.sync()
		expect(local.state.failing).toBe(false)
	})

	it('continues a first sync where it failed, and counts', async () => {
		const { state, remote } = server()
		for (const id of ['a', 'b', 'c', 'd', 'e']) state.rows.set(id, row(id))
		const local = new LocalCopy(remote, memory().storage)
		const { documents } = remote
		let calls = 0
		remote.documents = async (ids) => {
			if (++calls === 2) throw new Error('offline')
			return documents(ids)
		}
		const seen: string[] = []
		local.subscribe(() => {
			const { progress } = local.state
			if (progress) seen.push(`${progress.done}/${progress.total}`)
		})
		await local.sync()
		expect(local.state.copy).toBeUndefined()
		state.asked.length = 0
		await local.sync()
		expect(state.asked).toEqual([['c', 'd', 'e'], ['e']])
		expect(titles(local)).toHaveLength(5)
		expect(local.state.progress).toBeUndefined()
		expect(seen).toContain('4/5')
	})

	it('holds nothing once forgotten, until it is resumed', async () => {
		const dropped = vi.fn()
		const { remote, state } = server()
		state.rows.set('a', row('a'))
		const { held, storage } = memory()
		const local = new LocalCopy(remote, storage, dropped)
		await local.sync()
		await local.forget()
		await local.sync()
		expect(local.state).toMatchObject({ gone: true, copy: undefined })
		expect(held.documents.size).toBe(0)
		expect(dropped).toHaveBeenCalledTimes(1)
		await local.resume()
		expect(local.state.gone).toBe(false)
		expect(titles(local)).toEqual(['a v1'])
		// Another user takes over
		state.owner = { ...state.owner, user: 'b' }
		await local.sync()
		expect(dropped).toHaveBeenCalledTimes(2)
	})
})
