// The page's side of the service worker: updates, removal and being installed
import { useSyncExternalStore } from 'react'
import { isSignedOut, reload, watchSignedOut } from '../api'
import { watchPath } from '../router'

type Text = {
	unsaved(): boolean
	flush(): Promise<unknown>
}

const HOUR = 60 * 60_000
const ON_RETURN = 10 * 60_000

let text: Text = { unsaved: () => false, flush: async () => {} }
let registration: ServiceWorkerRegistration | undefined
// A newer build than this page's is in charge
let ready = false
let checked = 0
// By signing out
let removed = false
const listeners = new Set<() => void>()

function setReady(next: boolean) {
	if (next === ready) return
	ready = next
	for (const listener of listeners) listener()
}

export const useUpdateReady = () =>
	useSyncExternalStore(
		(listener) => {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		() => ready,
	)

export const standalone = () =>
	matchMedia('(display-mode: standalone)').matches ||
	(navigator as { standalone?: boolean }).standalone === true

// Nothing on screen that a reload would take away
const atRest = () =>
	!text.unsaved() &&
	location.pathname !== '/new' &&
	!document.querySelector('dialog[open]') &&
	!document.activeElement?.matches(
		'input, textarea, select, [contenteditable="true"]',
	)

// Asks the worker whether this page's files are of its build
function compare() {
	const worker = navigator.serviceWorker.controller
	if (!worker) return
	const assets = Array.from(
		document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>(
			'script[src], link[rel="stylesheet"]',
		),
		(one) => new URL('src' in one ? one.src : one.href).pathname,
	)
	const { port1, port2 } = new MessageChannel()
	port1.onmessage = (event) => {
		setReady(!event.data)
		port1.close()
	}
	worker.postMessage({ assets }, [port2])
}

// False while there is text a reload would lose
export async function reloadForUpdate() {
	await text.flush()
	if (text.unsaved()) return false
	location.reload()
	return true
}

function register() {
	void navigator.serviceWorker
		.register('/sw.js', { updateViaCache: 'none' })
		.then((registered) => {
			registration = registered
			// It may have lost what it stored
			registered.active?.postMessage({})
			check()
		})
		.catch((error) => console.warn('No offline start', error))
}

function check(unlessWithin = 0) {
	if (Date.now() - checked < unlessWithin) return
	checked = Date.now()
	// Offline, signed out or unregistered: the next check will do
	registration?.update().catch(() => {})
}

// Only where asking is silent: browsers may prompt a tab
const persist = () => void navigator.storage?.persist?.().catch(() => {})

export function startApp(given: Text) {
	text = given
	addEventListener('online', reload)
	addEventListener('appinstalled', persist)
	if (standalone()) persist()
	const workers = navigator.serviceWorker
	if (!workers) return
	workers.addEventListener('controllerchange', compare)
	// It may have changed before this page listened
	compare()
	let path = location.pathname
	watchPath(() => {
		if (location.pathname === path) return
		path = location.pathname
		// Once the new page has taken focus
		setTimeout(() => {
			if (ready && atRest()) location.reload()
		}, 100)
	})
	register()
	watchSignedOut(() => {
		// Signed in again without leaving the page
		if (!removed || isSignedOut()) return
		removed = false
		register()
	})
	document.addEventListener('visibilitychange', () => {
		if (document.visibilityState === 'visible') check(ON_RETURN)
	})
	addEventListener('online', () => check())
	setInterval(check, HOUR)
}

// On signing out: the next start must reach the sign-in
export async function removeApp() {
	removed = true
	const registered = await navigator.serviceWorker?.getRegistrations()
	await Promise.all((registered ?? []).map((one) => one.unregister()))
	if (typeof caches === 'undefined') return
	const names = await caches.keys()
	await Promise.all(names.map((name) => caches.delete(name)))
}
