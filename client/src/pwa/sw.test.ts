import { beforeEach, describe, expect, it } from 'vitest'
import { precacheList, serviceWorker } from './build'
import source from './sw.js?raw'

const ORIGIN = 'https://kb.example.com'
const PAGE =
	'<meta name="csp-nonce" content="n"><script src="/assets/index-a.js"></script>'
const NAMES = [
	'index.html',
	'assets/index-a.js',
	'assets/editor-b.js',
	'assets/index-c.css',
	'assets/Geist-d.woff2',
]

type Answer = {
	status?: number
	redirected?: boolean
	type?: string
	headers?: Record<string, string>
	body?: string
}

function response({
	status = 200,
	redirected = false,
	type = 'basic',
	headers = {},
	body = '',
}: Answer) {
	const made = {
		status,
		redirected,
		type,
		body,
		headers: new Headers(headers),
		clone: () => made,
		text: async () => body,
	}
	return made
}

type Stored = ReturnType<typeof response>

const TYPES: Record<string, string> = {
	html: 'text/html; charset=utf-8',
	js: 'text/javascript',
	css: 'text/css',
	woff2: 'font/woff2',
}

const good = (path: string) =>
	response({
		headers: {
			'Content-Type': TYPES[path.split('.').at(-1) ?? ''] ?? '',
			'Content-Security-Policy': "default-src 'none'",
		},
		body: path === '/index.html' ? PAGE : path,
	})

const LOGIN = response({
	headers: { 'Content-Type': 'text/html' },
	body: '<form>Sign in</form>',
})

let stores: Map<string, Map<string, Stored>>
let served: (path: string) => Stored
let fetched: string[]
let listeners: Record<string, (event: unknown) => void>
let skipped: boolean

const path = (key: string | { url: string }) =>
	new URL(typeof key === 'string' ? key : key.url, ORIGIN).pathname

const cacheOf = (name: string) => {
	const held = stores.get(name) ?? new Map<string, Stored>()
	stores.set(name, held)
	return {
		match: async (key: string) => held.get(path(key)),
		put: async (key: string, value: Stored) => void held.set(path(key), value),
	}
}

const caches = {
	open: async (name: string) => cacheOf(name),
	has: async (name: string) => stores.has(name),
	keys: async () => [...stores.keys()],
	delete: async (name: string) => stores.delete(name),
	match: async (key: string, { cacheName }: { cacheName?: string } = {}) =>
		[...stores]
			.filter(([name]) => !cacheName || name === cacheName)
			.map(([, held]) => held.get(path(key)))
			.find(Boolean),
}

async function worker(names = NAMES) {
	const script = await serviceWorker(source, names, PAGE)
	const scope = {
		location: { origin: ORIGIN },
		clients: { claim: async () => {} },
		skipWaiting: async () => void (skipped = true),
		addEventListener: (type: string, listener: (event: unknown) => void) => {
			listeners[type] = listener
		},
	}
	const request = async (url: string) => {
		fetched.push(path(url))
		return served(path(url))
	}
	new Function('self', 'caches', 'fetch', 'Response', script)(
		scope,
		caches,
		request,
		function Response() {},
	)
	return {
		version: /VERSION = "(\w+)"/.exec(script)?.[1] ?? '',
		run(type: string, event: object = {}) {
			let work: Promise<unknown> = Promise.resolve()
			listeners[type]?.({
				...event,
				waitUntil: (p: Promise<unknown>) => (work = p),
			})
			return work
		},
		answers(url: string, { mode = 'cors', method = 'GET' } = {}) {
			let answer: Promise<Stored> | undefined
			listeners.fetch?.({
				request: { url: new URL(url, ORIGIN).href, mode, method },
				respondWith: (p: Promise<Stored>) => (answer = p),
			})
			return answer
		},
	}
}

beforeEach(() => {
	stores = new Map()
	served = good
	fetched = []
	listeners = {}
	skipped = false
})

describe('the precache list', () => {
	it('is the page and every asset of the build', () => {
		expect(
			precacheList([...NAMES, 'sw.js', 'manifest.webmanifest', 'assets/a.map']),
		).toEqual([
			'/assets/Geist-d.woff2',
			'/assets/editor-b.js',
			'/assets/index-a.js',
			'/assets/index-c.css',
			'/index.html',
		])
	})

	it('versions the worker by its source, files and page', async () => {
		const version = async (...args: Parameters<typeof serviceWorker>) =>
			(await serviceWorker(...args)).split('\n')[0]
		const first = await version(source, NAMES, PAGE)
		expect(await version(source, [...NAMES].reverse(), PAGE)).toBe(first)
		expect(await version(source + ' ', NAMES, PAGE)).not.toBe(first)
		expect(await version(source, NAMES.slice(0, -1), PAGE)).not.toBe(first)
		expect(await version(source, NAMES, PAGE + ' ')).not.toBe(first)
		await expect(serviceWorker(source, ['assets/a.js'], '')).rejects.toThrow()
	})
})

describe('installing', () => {
	it('stores the whole build', async () => {
		const sw = await worker()
		await sw.run('install')
		expect(
			[...(stores.get(`shell-${sw.version}`)?.keys() ?? [])].sort(),
		).toEqual(precacheList(NAMES))
		expect(skipped).toBe(true)
	})

	it.each<[string, string, Stored]>([
		['a sign-in page for a script', '/assets/editor-b.js', LOGIN],
		['a sign-in page for the app', '/index.html', LOGIN],
		[
			'a redirect to one',
			'/index.html',
			response({ status: 0, type: 'opaqueredirect' }),
		],
		[
			'a followed redirect',
			'/assets/index-a.js',
			response({
				redirected: true,
				headers: { 'Content-Type': TYPES.js ?? '' },
			}),
		],
		[
			'a refusal',
			'/index.html',
			response({ status: 401, headers: { 'Content-Type': 'text/html' } }),
		],
		[
			'a missing file',
			'/assets/index-a.js',
			response({ status: 404, headers: { 'Content-Type': TYPES.js ?? '' } }),
		],
		[
			'the page of another build',
			'/index.html',
			response({
				headers: good('/index.html').headers as never,
				body: PAGE.replace('index-a', 'index-z'),
			}),
		],
	])('stores nothing given %s', async (_, broken, answer) => {
		served = (p) => (p === broken ? answer : good(p))
		const sw = await worker()
		await expect(sw.run('install')).rejects.toThrow('Not stored')
		expect(stores.has(`shell-${sw.version}`)).toBe(false)
		expect(skipped).toBe(false)
	})

	it('copies assets it holds, never the page', async () => {
		await (await worker()).run('install')
		fetched = []
		await (await worker([...NAMES, 'assets/new-e.js'])).run('install')
		expect(fetched.sort()).toEqual(['/assets/new-e.js', '/index.html'])
	})

	// Deploying an earlier build again: its cache is there and may be in use
	it('leaves a build it already holds when installing it again fails', async () => {
		await (await worker()).run('install')
		const sw = await worker()
		served = () => LOGIN
		await expect(sw.run('install')).rejects.toThrow('Not stored')
		expect((await sw.answers('/', { mode: 'navigate' }))?.body).toBe(PAGE)
	})
})

describe('in charge', () => {
	it('keeps the five caches before its own', async () => {
		for (const name of [1, 2, 3, 4, 5, 6]) cacheOf(`shell-${name}`)
		cacheOf('other')
		const sw = await worker()
		await sw.run('install')
		await sw.run('activate')
		expect([...stores.keys()]).toEqual([
			...[2, 3, 4, 5, 6].map((name) => `shell-${name}`),
			'other',
			`shell-${sw.version}`,
		])
	})

	it('answers pages with the stored one, and assets from any build', async () => {
		const sw = await worker()
		await sw.run('install')
		await cacheOf('shell-old').put('/assets/old.js', good('/assets/old.js'))
		served = () => {
			throw new Error('offline')
		}
		for (const url of ['/', '/d/abc', '/p/x/f/y?q=1']) {
			expect((await sw.answers(url, { mode: 'navigate' }))?.body).toBe(PAGE)
		}
		expect((await sw.answers('/assets/old.js'))?.body).toBe('/assets/old.js')
	})

	it.each([
		'/api/sync',
		'/api',
		'/mcp',
		'/signin?to=%2F',
		'/cdn-cgi/access/logout',
		'/sw.js',
		'/manifest.webmanifest',
		'https://elsewhere.example/',
	])('leaves %s to the network', async (url) => {
		const sw = await worker()
		expect(sw.answers(url, { mode: 'navigate' })).toBeUndefined()
		expect(sw.answers(url)).toBeUndefined()
	})

	it('leaves writes to the network', async () => {
		const sw = await worker()
		expect(
			sw.answers('/', { method: 'POST', mode: 'navigate' }),
		).toBeUndefined()
	})

	it.each([
		[['/assets/index-a.js', '/assets/index-c.css'], true],
		[['/assets/index-a.js', '/assets/index-z.css'], false],
	])(
		'tells a page with %j whether it is of this build: %s',
		async (assets, is) => {
			const replies: boolean[] = []
			const ports = [{ postMessage: (reply: boolean) => replies.push(reply) }]
			await (await worker()).run('message', { data: { assets }, ports })
			expect(replies).toEqual([is])
		},
	)

	it('stores the build again once emptied', async () => {
		const sw = await worker()
		await sw.run('install')
		stores.clear()
		await sw.run('message', { data: {}, ports: [] })
		expect(stores.get(`shell-${sw.version}`)?.size).toBe(
			precacheList(NAMES).length,
		)
		fetched = []
		await sw.run('message', { data: {}, ports: [] })
		expect(fetched).toEqual([])
	})
})
