// Text not saved is kept on the device as it is typed, and carried on after a
// reload. No DOM: the simulation runs it
import { newId } from '../../../src/service/shared'
import type { Doc } from '../api'
import { titleOf, type Held, type Session, type Store } from './store'

// Of a record. Change it only along with a way to read the ones before
const VERSION = 1
export const STORE_WITHIN = 200

export type Draft = Held & { sid: string; v: number; at: string }

export type Vault = {
	all(): Promise<Draft[]>
	// In one transaction
	write(put?: Draft, remove?: string): Promise<void>
}

// Which records a tab still open has: by lock names
export type Tabs = {
	// One tab at a time
	exclusive(work: () => Promise<void>): Promise<void>
	held(): Promise<string[]>
	// Resolves once held, to what lets go
	hold(name: string): Promise<() => void>
}

const pageOf = (held: Held) => held.doc.id || held.newPage.id

type Entry = {
	// A record for each session, so tabs never write over each other
	sid: string
	release: Promise<() => void>
	rev: number
	outgoing: number
	at: string
	// There is a record
	stored: boolean
}

export function keepDrafts(
	store: Store,
	vault: Vault,
	tabs: Tabs,
	{
		// Signed out, so nothing may be written
		blocked = () => false,
		// Pages as typed, for lists and search
		publish = () => {},
	}: { blocked?: () => boolean; publish?: (pages: Doc[]) => void } = {},
) {
	const entries = new Map<Session, Entry>()
	let timer: ReturnType<typeof setTimeout> | undefined
	let restoring = false
	// Records of someone else are on the device
	let others = false

	const lockName = (sid: string, page: string) => `kb-draft:${sid}:${page}`

	const entryFor = (session: Session) => {
		let entry = entries.get(session)
		if (!entry) {
			const sid = newId()
			entry = {
				sid,
				release: tabs.hold(lockName(sid, session.pageId)),
				rev: -1,
				outgoing: 0,
				at: '',
				stored: false,
			}
			entries.set(session, entry)
		}
		return entry
	}

	const onDevice = (session: Session, next: boolean) => {
		if (session.onDevice === next) return
		session.onDevice = next
		store.emit()
	}

	const anothers = (user: string | undefined) => !!user && user !== store.user()

	const setOthers = (next: boolean) => {
		if (others === next) return
		others = next
		store.emit()
	}

	const drop = (session: Session) => {
		const entry = entries.get(session)
		if (!entry) return Promise.resolve()
		entries.delete(session)
		session.onDevice = false
		return vault
			.write(undefined, entry.sid)
			.catch(() => {})
			.then(async () => (await entry.release)())
	}

	const publishUnsent = () => {
		const user = store.user()
		const pages: Doc[] = []
		for (const session of store.all()) {
			const { doc, draft, pending } = session.state
			if (!pending || (user && session.user !== user)) continue
			pages.push({
				...doc,
				id: session.pageId,
				title: titleOf(session),
				body: draft.body,
				tags: draft.tags,
				properties: draft.properties as Doc['properties'],
				updated_by: user ?? doc.updated_by,
				updated_at: entries.get(session)?.at || doc.updated_at,
			})
		}
		publish(pages)
	}

	// Another's text leaves the page once the device holds it, to come back when
	// they do
	const setAside = () => {
		for (const [session, entry] of entries) {
			if (!anothers(session.user) || !session.onDevice || behind(session)) {
				continue
			}
			session.halt()
			entries.delete(session)
			store.remove(session)
			void entry.release.then((release) => release())
			setOthers(true)
		}
	}

	const write = (session: Session, entry: Entry) => {
		const held = session.snapshot()
		if (!held) return drop(session)
		// Left behind, so that it is stored once it may be
		if (blocked()) {
			onDevice(session, false)
			return Promise.resolve()
		}
		if (entry.rev !== session.rev) entry.at = new Date().toISOString()
		entry.rev = session.rev
		entry.outgoing = session.outgoing
		return vault
			.write({ ...held, sid: entry.sid, v: VERSION, at: entry.at })
			.then(
				() => {
					entry.stored = true
					onDevice(session, true)
					setAside()
				},
				() => onDevice(session, false),
			)
	}

	const behind = (session: Session) => {
		const entry = entries.get(session)
		return (
			!entry || entry.rev !== session.rev || entry.outgoing !== session.outgoing
		)
	}

	// Starts writing everything that changed, at once
	const flush = () => {
		clearTimeout(timer)
		timer = undefined
		const all = new Set(store.all())
		const dropped = [...entries.keys()]
			.filter((session) => !all.has(session))
			.map(drop)
		const writes = [...all]
			.filter(
				(session) =>
					behind(session) && (entries.has(session) || session.snapshot()),
			)
			.map((session) => write(session, entryFor(session)))
		publishUnsent()
		return Promise.all([...dropped, ...writes])
	}

	const changed = () => {
		if (restoring) return
		const all = store.all()
		const due = all.filter(
			(session) =>
				behind(session) && (entries.has(session) || session.snapshot()),
		)
		// A write about to leave: the device holds it first
		const now = due.some(
			(session) => session.outgoing !== (entries.get(session)?.outgoing ?? 0),
		)
		if (now) void flush()
		else if (
			due.length ||
			[...entries.keys()].some((session) => !all.includes(session))
		) {
			timer ??= setTimeout(() => void flush(), STORE_WITHIN)
		}
	}
	store.subscribe(changed)

	// Takes up what no open tab has. One page is one tab's at a time
	const restore = () =>
		tabs
			.exclusive(async () => {
				const held = await tabs.held()
				const records = (await vault.all()).sort((a, b) =>
					a.at < b.at ? -1 : 1,
				)
				for (const record of records) {
					// Of another version of the app: left for it
					if (record.v !== VERSION || blocked() || anothers(record.user)) {
						continue
					}
					const page = pageOf(record)
					const taken = held.some(
						(name) =>
							name.startsWith(lockName(record.sid, '')) ||
							name.endsWith(`:${page}`),
					)
					if (taken) continue
					const open = store.get(page) ?? store.get(record.key)
					// After what is here has been saved
					if (open?.snapshot()) continue
					const sid = newId()
					const release = tabs.hold(lockName(sid, page))
					await release
					held.push(lockName(sid, page))
					// Moved to a record of ours before anything is done with it
					try {
						await vault.write({ ...record, sid }, record.sid)
					} catch {
						;(await release)()
						continue
					}
					// Someone else may have signed in meanwhile
					if (anothers(record.user)) {
						;(await release)()
						continue
					}
					restoring = true
					const session = open ?? store.revive(record)
					open?.restore(record)
					session.onDevice = true
					entries.set(session, {
						sid,
						release,
						rev: session.rev,
						outgoing: session.outgoing,
						at: record.at,
						stored: true,
					})
					restoring = false
					store.emit()
					publishUnsent()
				}
				setOthers(records.some((record) => anothers(record.user)))
			})
			.catch((error: unknown) => console.warn('Text not restored', error))

	const records = (user: string | undefined) =>
		vault.all().then(
			(all) => all.filter((record) => record.user === user),
			() => [] as Draft[],
		)

	return {
		flush,
		restore,
		othersKept: () => others,

		// Who is signed in is now known, or someone else
		async ownerChanged() {
			setAside()
			await flush()
			await restore()
		},

		// Pages with text not on the server, here or in other tabs
		async unsent(user: string | undefined) {
			await flush()
			const pages = new Set((await records(user)).map(pageOf))
			for (const session of store.all()) {
				if (session.user === user && session.snapshot()) {
					pages.add(session.pageId)
				}
			}
			return pages.size
		},

		// Signed out: what was stored goes, and is not sent
		async forget(user: string | undefined) {
			for (const session of store.all()) {
				// One never stored stays, as the warning could not count it
				if (session.user !== user || !entries.get(session)?.stored) continue
				session.halt()
				store.remove(session)
				await drop(session)
			}
			for (const record of await records(user)) {
				await vault.write(undefined, record.sid).catch(() => {})
			}
			publishUnsent()
		},
	}
}
