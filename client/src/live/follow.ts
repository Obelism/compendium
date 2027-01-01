import type { Pos } from '../../../src/app/live-types'
import type { Seen } from './connection'

// Long enough for a page change or a reconnect
export const GONE_AFTER = 5000
export const OFFLINE_AFTER = 15_000
export const NOTE_FOR = 4000
const MAX_HOPS = 6
const HOPS_WITHIN = 5000

export type Following = { user: string | null; note: string | null }

export type Port = {
	page: string
	offset(pos: Pos): number
	reveal(at: number, reading: boolean): () => void
}

export function targetOf(seen: Seen[], user: string) {
	let latest: Seen | undefined
	for (const one of seen) {
		if (one.user === user && one.rank >= (latest?.rank ?? 0)) latest = one
	}
	if (!latest) return
	const head = latest.caret?.head
	const pos = head ?? latest.top ?? null
	return { page: latest.page, pos, reading: !head }
}

const MODIFIERS = new Set([
	'Tab',
	'Shift',
	'Control',
	'Alt',
	'Meta',
	'CapsLock',
])

/** Whether input means the viewer takes over. No key for a pointer or wheel */
export function takesOver(key: string | undefined, onControls: boolean) {
	if (key === 'Escape') return true
	return !onControls && (key === undefined || !MODIFIERS.has(key))
}

export function createFollow(host: {
	seen(): Seen[]
	online(): boolean
	path(): string
	go(path: string): void
	name(user: string): string
}) {
	let state: Following = { user: null, note: null }
	const listeners = new Set<() => void>()
	let port: Port | undefined
	// Where following put the viewer: anywhere else was their own doing
	let expected = ''
	let shown = ''
	let hops: number[] = []
	let lost: ReturnType<typeof setTimeout> | undefined
	let waiting: 'gone' | 'offline' | undefined
	let noted: ReturnType<typeof setTimeout> | undefined
	let cancel = () => {}

	function publish(next: Following) {
		state = next
		for (const listener of listeners) listener()
	}

	function found() {
		clearTimeout(lost)
		waiting = undefined
	}

	function wait(why: 'gone' | 'offline', after: number, note: string) {
		if (waiting === why) return
		clearTimeout(lost)
		waiting = why
		lost = setTimeout(() => stop(note), after)
	}

	function reset() {
		found()
		clearTimeout(noted)
		cancel()
		cancel = () => {}
		shown = ''
		hops = []
	}

	function stop(note: string | null = null) {
		if (!state.user && !state.note) return
		reset()
		publish({ user: null, note })
		if (note) noted = setTimeout(() => stop(), NOTE_FOR)
	}

	// Two who follow each other must not chase one another for ever
	function go(path: string) {
		const now = Date.now()
		hops = [...hops.filter((at) => now - at < HOPS_WITHIN), now]
		if (hops.length > MAX_HOPS) return stop('Stopped following')
		cancel()
		shown = ''
		expected = path
		host.go(path)
	}

	function check() {
		const { user } = state
		if (!user) return
		// Nothing is known of anyone without a connection
		if (!host.online()) {
			const note = 'Stopped following: no connection'
			return wait('offline', OFFLINE_AFTER, note)
		}
		const target = targetOf(host.seen(), user)
		if (!target) {
			const note = `Stopped following: ${host.name(user)} left the page`
			return wait('gone', GONE_AFTER, note)
		}
		found()
		const path = `/d/${target.page}`
		if (host.path() !== path) return go(path)
		if (port?.page !== target.page || !target.pos) return
		const at = port.offset(target.pos)
		const key = `${target.page} ${target.reading} ${at}`
		if (key === shown) return
		shown = key
		cancel()
		cancel = port.reveal(at, target.reading)
	}

	return {
		subscribe(listener: () => void) {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		get: () => state,
		check,
		stop: () => stop(),

		toggle(user: string) {
			const on = state.user === user
			reset()
			expected = host.path()
			publish({ user: on ? null : user, note: null })
			check()
		},

		navigated() {
			if (state.user && host.path() !== expected) stop()
		},
		brought: () => !!state.user && host.path() === expected,

		attach(next: Port) {
			port = next
			shown = ''
			check()
			return () => {
				if (port !== next) return
				cancel()
				port = undefined
			}
		},
	}
}
