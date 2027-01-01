// The build prepends VERSION and FILES
const PREFIX = 'shell-'
const CACHE = PREFIX + VERSION
const SHELL = '/index.html'
const NETWORK = /^\/(api|mcp|cdn-cgi|signin|sw\.js|manifest\.webmanifest)(\/|$)/
const TYPES = { html: 'text/html', js: 'javascript', css: 'css', woff2: 'font' }

// A sign-in page must never be stored as one of the app's files
async function usable(path, response) {
	const type = TYPES[path.slice(path.lastIndexOf('.') + 1)]
	if (
		!type ||
		response.status !== 200 ||
		response.redirected ||
		response.type !== 'basic' ||
		!response.headers.get('Content-Type')?.includes(type)
	) {
		return false
	}
	if (path !== SHELL) return true
	const html = await response.clone().text()
	// Of this build, not of one a deploy is replacing
	const assets = html.match(/\/assets\/[^"']+/g) ?? []
	return (
		html.includes('name="csp-nonce"') &&
		response.headers.has('Content-Security-Policy') &&
		assets.length > 0 &&
		assets.every((asset) => FILES.includes(asset))
	)
}

// Without a cache name: in any build's
const held = (request, cacheName) =>
	caches.match(request, { cacheName, ignoreVary: true })

async function store(cache, path) {
	// Named after its content, so a copy held is the same file
	const response =
		(path !== SHELL && (await held(path))) ||
		(await fetch(path, { cache: 'no-cache', redirect: 'manual' }))
	if (!(await usable(path, response))) throw new Error(`Not stored: ${path}`)
	await cache.put(path, response)
}

async function fill() {
	// After a revert it is already there, and perhaps in use
	const existed = await caches.has(CACHE)
	const cache = await caches.open(CACHE)
	try {
		await Promise.all(FILES.map((path) => store(cache, path)))
	} catch (error) {
		if (!existed) await caches.delete(CACHE)
		throw error
	}
}

async function activate() {
	const others = (await caches.keys()).filter(
		(name) => name.startsWith(PREFIX) && name !== CACHE,
	)
	// A tab still running one of the five builds before finds its files
	await Promise.all(others.slice(0, -5).map((name) => caches.delete(name)))
	await self.clients.claim()
}

// No waiting: a fixed build must not depend on the pages of a broken one
self.addEventListener('install', (event) =>
	event.waitUntil(fill().then(() => self.skipWaiting())),
)
self.addEventListener('activate', (event) => event.waitUntil(activate()))
self.addEventListener('message', (event) => {
	const { data, ports } = event
	// Whether a page's files are of this build
	if (data.assets) {
		ports[0].postMessage(data.assets.every((path) => FILES.includes(path)))
	} else {
		// Emptied by a sign-out that this worker survived, or by the browser
		event.waitUntil(held(SHELL, CACHE).then((shell) => shell || fill()))
	}
})
self.addEventListener('fetch', (event) => {
	const { request } = event
	const url = new URL(request.url)
	if (
		request.method !== 'GET' ||
		url.origin !== self.location.origin ||
		NETWORK.test(url.pathname)
	) {
		return
	}
	let stored
	if (url.pathname.startsWith('/assets/')) stored = held(request)
	else if (request.mode === 'navigate') stored = held(SHELL, CACHE)
	else return
	event.respondWith(stored.then((response) => response ?? fetch(request)))
})
