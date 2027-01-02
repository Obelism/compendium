// The local copy and how it stays equal to the server's
import { visibleValue } from '../../../src/service/values'
import type {
	SyncDocument,
	SyncDocuments,
	SyncSnapshot,
} from '../../../src/service/sync-types'
import { equal } from './equal'
import type { Copy, Doc } from './types'

// Of what is stored: another number is discarded and fetched again
export const SCHEMA = 1

export type Owner = {
	user: string
	instance: string
	auth: 'access' | 'trusted'
}

type Stamps = [string, number, string][]

export type Saved = {
	schema: number
	owner: Owner
	digest: string
	stamps: Stamps
} & Pick<Copy, 'projects' | 'folders' | 'collections' | 'logo'>

export type Storage = {
	load(): Promise<{ saved?: Saved; documents: SyncDocument[] }>
	// In one transaction
	write(change: {
		saved?: Saved
		put: SyncDocument[]
		remove: string[]
	}): Promise<void>
	clear(): Promise<void>
}

export type Remote = {
	me(): Promise<Owner>
	snapshot(known?: string): Promise<SyncSnapshot>
	documents(ids: string[]): Promise<SyncDocuments>
}

export type State = {
	// Absent until there is something to show
	copy?: Copy
	owner?: Owner
	// A sync has succeeded since the page was opened
	synced: boolean
	error: string
	// More than once in a row, so worth saying
	failing: boolean
	// Signed out: nothing is held or stored until resumed
	gone: boolean
	// Of a first sync
	progress?: { done: number; total: number }
}

const BATCH = 500

const sameOwner = (a: Owner, b: Owner) =>
	a.user === b.user && a.instance === b.instance

// A document as a write answered it, in the shape the copy holds
export function toRow(
	copy: Copy,
	doc: Doc,
	held: SyncDocument | undefined,
): SyncDocument | undefined {
	const project = copy.projects.find((p) => p.slug === doc.project)
	if (!project) return undefined
	const properties = { ...held?.properties }
	for (const field of doc.collection?.fields ?? []) {
		const value = doc.properties?.[field.name]
		if (value !== undefined) properties[field.id] = value
		// Cleared, as opposed to hidden by the field's present definition
		else if (visibleValue(field, properties[field.id]) !== undefined) {
			properties[field.id] = undefined
		}
	}
	return {
		id: doc.id,
		project_id: project.id,
		folder_id: doc.folderId,
		collection_id: doc.collection?.id ?? null,
		title: doc.title,
		body: doc.body,
		properties,
		tags: doc.tags,
		version: doc.version,
		created_by: doc.created_by ?? held?.created_by ?? doc.updated_by,
		updated_by: doc.updated_by,
		created_at: doc.created_at ?? held?.created_at ?? doc.updated_at,
		updated_at: doc.updated_at,
		archived_at: doc.archived_at,
		source: 'web',
		// Unknown, so that the next sync fetches the row itself
		stamp: '',
		write_id: null,
	}
}

export class LocalCopy {
	state: State = { synced: false, error: '', failing: false, gone: false }
	private listeners = new Set<() => void>()
	private saved?: Saved
	private running?: Promise<void>
	private queued?: Promise<void>
	// Written here while a sync was running, which may not have seen it
	private touched = new Set<string>()
	// Bumped when the copy is thrown away, so that a running sync drops out
	private epoch = 0
	private failures = 0
	// Rows of a sync that has not been applied, so a retry continues
	private fetched = new Map<string, SyncDocument>()

	constructor(
		private remote: Remote,
		private storage: Storage,
		// The copy was thrown away because of who is, or is not, signed in
		private dropped: () => void = () => {},
	) {}

	subscribe = (listener: () => void) => {
		this.listeners.add(listener)
		return () => {
			this.listeners.delete(listener)
		}
	}

	private set(part: Partial<State>) {
		const keys = Object.keys(part) as (keyof State)[]
		if (keys.every((key) => Object.is(this.state[key], part[key]))) return
		this.state = { ...this.state, ...part }
		for (const listener of this.listeners) listener()
	}

	async load() {
		const { saved, documents } = await this.storage.load()
		if (!saved) return
		if (saved.schema !== SCHEMA) return this.storage.clear()
		this.saved = saved
		const { owner, projects, folders, collections, logo = null } = saved
		this.set({
			owner,
			copy: {
				projects,
				folders,
				collections,
				logo,
				documents: new Map(documents.map((d) => [d.id, d])),
			},
		})
	}

	// Resolves when a sync that started after this call has ended
	sync = (): Promise<void> => {
		if (this.state.gone) return Promise.resolve()
		if (this.running) {
			return (this.queued ??= this.running.then(() => {
				this.queued = undefined
				return this.sync()
			}))
		}
		return (this.running = this.once().then(() => {
			this.running = undefined
		}))
	}

	private async once() {
		try {
			await this.pull()
		} catch (thrown) {
			this.set({
				error: thrown instanceof Error ? thrown.message : 'Sync failed',
				failing: ++this.failures > 1,
			})
		}
	}

	private async pull() {
		const epoch = this.epoch
		this.touched.clear()
		// A previous version stores the digest without the logo it covers
		const early = this.remote.snapshot(
			this.saved?.logo === undefined ? undefined : this.saved.digest,
		)
		// Looked at below, unless the owner turns out to be someone else
		early.catch(() => {})
		const owner = await this.remote.me()
		if (this.epoch !== epoch) return
		let snapshot = early
		if (this.state.owner && !sameOwner(this.state.owner, owner)) {
			await this.discard()
			snapshot = this.remote.snapshot()
		}
		const mine = this.epoch
		if (!equal(this.state.owner, owner)) this.set({ owner })
		const next = await snapshot

		const lists = next.unchanged ? this.saved : next
		const stamps = next.unchanged ? this.saved?.stamps : next.documents
		if (!lists || !stamps) throw new Error('Sync failed')

		// Against the rows held, whatever the digest says
		const held = this.state.copy?.documents
		const fetched = this.fetched
		let wanted = stamps
			.filter(([id, version, stamp]) => {
				const row = fetched.get(id) ?? held?.get(id)
				return row?.version !== version || row.stamp !== stamp
			})
			.map(([id]) => id)
		while (wanted.length) {
			if (!this.state.copy) {
				const total = stamps.length
				this.set({ progress: { done: total - wanted.length, total } })
			}
			const result = await this.remote.documents(wanted.slice(0, BATCH))
			if (this.epoch !== mine) return
			for (const row of result.documents) fetched.set(row.id, row)
			wanted = [...result.pending, ...wanted.slice(BATCH)]
		}
		if (this.epoch !== mine) return
		this.fetched = new Map()
		await this.apply(owner, next.digest, stamps, lists, fetched)
	}

	// Without an await before the new state, so no view sees half of it
	private apply(
		owner: Owner,
		digest: string,
		stamps: Stamps,
		{
			projects,
			folders,
			collections,
			logo = null,
		}: Saved | Exclude<SyncSnapshot, { unchanged: true }>,
		fetched: Map<string, SyncDocument>,
	) {
		const before = this.state.copy
		const held = before?.documents
		const documents = new Map<string, SyncDocument>()
		const put: SyncDocument[] = []
		for (const [id] of stamps) {
			const local = held?.get(id)
			let row = fetched.get(id) ?? local
			// Written here since, and newer than what was fetched
			if (
				local &&
				this.touched.has(id) &&
				(!row || local.version > row.version)
			) {
				row = local
			}
			if (!row) continue
			documents.set(id, row)
			if (row !== local) put.push(row)
		}
		// Made here while the sync was running
		for (const id of this.touched) {
			const local = held?.get(id)
			if (local && !documents.has(id)) documents.set(id, local)
		}
		const remove = [...(held?.keys() ?? [])].filter((id) => !documents.has(id))

		// An equal list stays the same object, so views of it are not redone
		const keep = <T>(old: T | undefined, next: T) =>
			old && equal(old, next) ? old : next
		const lists = {
			projects: keep(before?.projects, projects),
			folders: keep(before?.folders, folders),
			collections: keep(before?.collections, collections),
			logo: keep(before?.logo, logo),
		}
		const changed =
			!before ||
			lists.projects !== before.projects ||
			lists.folders !== before.folders ||
			lists.collections !== before.collections ||
			lists.logo !== before.logo ||
			put.length > 0 ||
			remove.length > 0
		const stored = !changed && digest === this.saved?.digest
		this.saved = {
			schema: SCHEMA,
			owner,
			digest,
			stamps,
			projects,
			folders,
			collections,
			logo,
		}
		this.failures = 0
		this.set({
			synced: true,
			error: '',
			failing: false,
			progress: undefined,
			...(changed && { copy: { ...lists, documents } }),
		})
		if (stored) return
		return this.storage.write({ saved: this.saved, put, remove })
	}

	// What a write of our own answered, shown without waiting for a sync
	put(doc: Doc) {
		const { copy } = this.state
		if (!copy) return
		const held = copy.documents.get(doc.id)
		if (held && doc.version < held.version) return
		if (held && doc.version === held.version && held.stamp) return
		const row = toRow(copy, doc, held)
		if (!row) return
		this.touched.add(doc.id)
		this.set({
			copy: { ...copy, documents: new Map(copy.documents).set(doc.id, row) },
		})
		void this.storage.write({ put: [row], remove: [] })
	}

	private async discard(part: Partial<State> = {}) {
		this.epoch++
		this.saved = undefined
		this.touched.clear()
		this.fetched = new Map()
		this.failures = 0
		this.set({
			copy: undefined,
			owner: undefined,
			synced: false,
			error: '',
			failing: false,
			progress: undefined,
			...part,
		})
		this.dropped()
		await this.storage.clear()
	}

	// Signing out, here or in another tab
	forget = () => this.discard({ gone: true })

	// Signed in again
	resume() {
		if (!this.state.gone) return
		this.set({ gone: false })
		return this.sync()
	}
}
