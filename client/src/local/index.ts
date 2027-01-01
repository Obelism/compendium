// The one local copy of this tab, what keeps it current and how views read it
import { useRef, useSyncExternalStore } from 'react'
import {
	api,
	ApiError,
	identify,
	isSignedOut,
	reload,
	watchSignedOut,
} from '../api'
import type {
	SyncDocuments,
	SyncSnapshot,
} from '../../../src/service/sync-types'
import { database } from './db'
import { LocalCopy, type Owner, type State } from './engine'
import { equal } from './equal'
import { createSession, type Channel } from './session'
import { clearStored, readStored, SIGNED_OUT, writeStored } from '../storage'
import type { Copy } from './types'
import { watchUnsent, withUnsent } from './unsent'

const EVERY = 60_000
// Until there is something to show, and while syncs fail
const SOON = 5000

const db = database()

export const local: LocalCopy = new LocalCopy(
	{
		me: () => api<Owner>('/me'),
		snapshot: (known) =>
			api<SyncSnapshot>(known ? `/sync?known=${known}` : '/sync'),
		documents: (ids) => api<SyncDocuments>('/sync/documents', 'POST', { ids }),
	},
	{
		...db,
		// Nothing is written back after a sign-out elsewhere
		write: async (change) => {
			if (!session.missed()) await db.write(change)
		},
	},
	clearStored,
)

identify(() => local.state.owner?.user)

const channel: Channel | undefined =
	typeof BroadcastChannel === 'undefined'
		? undefined
		: new BroadcastChannel('knowledge-base')

const session = createSession(local, channel, {
	mark: () => readStored(SIGNED_OUT),
	setMark: () => writeStored(SIGNED_OUT, String(Date.now())),
	probe: () =>
		api('/me').catch((error) => {
			if (!(error instanceof ApiError)) console.warn(error)
		}),
	isSignedOut,
	watchSignedOut,
})

export const { holds, askOthers, missed } = session

// After a write: everything shown is brought up to date
export function refresh() {
	reload()
	return local.sync()
}

export async function start() {
	await local.load()
	session.start()
	void local.sync()
	const visible = () => document.visibilityState === 'visible'
	const again = () => {
		if (visible()) session.check()
	}
	addEventListener('focus', again)
	addEventListener('online', again)
	// Also when restored from the back-forward cache
	addEventListener('pageshow', again)
	document.addEventListener('visibilitychange', again)
	setInterval(again, EVERY)
	setInterval(() => {
		if (!local.state.copy || local.state.error) again()
	}, SOON)
}

export async function signOut() {
	await session.signOut()
	location.assign('/cdn-cgi/access/logout')
}

// Renders again only when what is selected differs. `select` runs again only
// when what it reads does, as told by `from`
export function useLocal<T>(
	select: (state: State) => T,
	key = '',
	from: (state: State) => unknown = (state) => state,
	subscribe = local.subscribe,
): T {
	const last = useRef<{ from: unknown; key: string; value: T }>(undefined)
	return useSyncExternalStore(subscribe, () => {
		const { state } = local
		const read = from(state)
		const held = last.current
		if (held && held.from === read && held.key === key) return held.value
		const next = select(state)
		const value = held && equal(held.value, next) ? held.value : next
		last.current = { from: read, key, value }
		return value
	})
}

// The copy as the server has it. `key` names everything `view` depends on
// besides it
export const useCopy = <T>(view: (copy: Copy) => T, key: string) =>
	useLocal(
		(state) => state.copy && view(state.copy),
		key,
		(state) => state.copy,
	)

const watchShown = (listener: () => void) => {
	const stop = local.subscribe(listener)
	const unwatch = watchUnsent(listener)
	return () => {
		stop()
		unwatch()
	}
}

// With what is typed here and not sent yet
export const useView = <T>(view: (copy: Copy) => T, key: string) =>
	useLocal(
		(state) => state.copy && view(withUnsent(state.copy)),
		key,
		(state) => state.copy && withUnsent(state.copy),
		watchShown,
	)

export const useMe = () => useLocal((state) => state.owner)
