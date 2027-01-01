import { useSyncExternalStore } from 'react'
import { isSignedOut, watchSignedOut } from '../api'
import { local } from '../local'
import { shortName } from '../document/author'
import { navigate, watchPath } from '../router'
import { TAB } from '../tab'
import { createConnection, type Socket } from './connection'
import { createFollow, takesOver } from './follow'

export const live = createConnection({
	user: () => {
		const { owner, gone } = local.state
		if (gone || isSignedOut() || !navigator.onLine) return
		return owner?.user
	},
	page: () => /^\/d\/([0-9a-z]{12})$/.exec(location.pathname)?.[1] ?? null,
	hidden: () => document.visibilityState === 'hidden',
	open: () => {
		const url = new URL('/api/live', location.href)
		url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
		url.searchParams.set('tab', TAB)
		url.searchParams.set('keep', '1')
		return new WebSocket(url) as Socket
	},
	has: ({ id, version }) => {
		if (!id || version === undefined) return false
		const held = local.state.copy?.documents.get(id)
		return !!held && held.version >= version
	},
	sync: () => void local.sync(),
	frame: (draw) => requestAnimationFrame(draw),
})

export const nameOf = (user: string) =>
	user === local.state.owner?.user ? 'your other window' : shortName(user)

export const follow = createFollow({
	seen: live.seen,
	online: live.connected,
	path: () => location.pathname,
	go: (path) => navigate(path),
	name: nameOf,
})

function ownInput(event: Event) {
	const inside = (event.target as Element).closest?.('.people, .follow-pill')
	const key = event instanceof KeyboardEvent ? event.key : undefined
	if (!takesOver(key, !!inside)) return
	live.input()
	follow.stop()
}

const navigated = () => live.navigated(!follow.brought())

const INPUTS = ['wheel', 'touchmove', 'pointerdown', 'beforeinput', 'keydown']

export function startLive() {
	const shown = () => {
		live.visibility()
		if (document.visibilityState === 'visible') live.wake()
	}
	const watched: [EventTarget, string, () => void][] = [
		[window, 'online', live.wake],
		[window, 'offline', live.check],
		[window, 'focus', live.wake],
		[window, 'focus', live.focused],
		// An open socket keeps a page out of the back-forward cache
		[window, 'pagehide', live.stop],
		[window, 'pageshow', live.check],
		// A frozen tab cannot ping or say it left
		[document, 'freeze', live.stop],
		[document, 'resume', live.check],
		[document, 'visibilitychange', shown],
	]
	for (const [target, type, listener] of watched) {
		target.addEventListener(type, listener)
	}
	for (const type of INPUTS) {
		window.addEventListener(type, ownInput, { capture: true, passive: true })
	}
	const unwatch = [
		live.watchPlaces(follow.check),
		watchPath(follow.navigated),
		local.subscribe(live.check),
		watchSignedOut(live.check),
		watchPath(navigated),
	]
	live.check()
	live.visibility()
	return () => {
		for (const [target, type, listener] of watched) {
			target.removeEventListener(type, listener)
		}
		for (const type of INPUTS) {
			window.removeEventListener(type, ownInput, { capture: true })
		}
		for (const stop of unwatch) stop()
		follow.stop()
		live.stop()
	}
}

export const usePresence = () => useSyncExternalStore(live.subscribe, live.get)

export const useFollowing = () =>
	useSyncExternalStore(follow.subscribe, follow.get)
