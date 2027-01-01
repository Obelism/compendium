import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { badOrigin, originAllowed } from './auth'
import type { Live } from './live'
import type { Change } from './live-types'
import type { AppEnv } from './types'

const TAB = /^[0-9a-f]{32}$/

export function serveLive(c: Context<AppEnv>) {
	if (c.req.header('Upgrade')?.toLowerCase() !== 'websocket') {
		return c.json(
			{ error: 'upgrade_required', message: 'Expected a WebSocket' },
			426,
		)
	}
	// Browsers send cookies on a WebSocket from any site
	if (!originAllowed(c, c.req.header('Origin') ?? '')) return badOrigin(c)
	const tab = c.req.query('tab') ?? ''
	if (!TAB.test(tab)) {
		return c.json({ error: 'invalid_input', message: 'Not a tab id' }, 400)
	}
	const headers = new Headers(c.req.raw.headers)
	headers.set('X-Live-User', encodeURIComponent(c.get('user')))
	headers.set('X-Live-Tab', tab)
	return c.env.LIVE.getByName('live').fetch(new Request(c.req.url, { headers }))
}

// Never fails or slows the request it reports on
export function tellLive(
	c: Context<AppEnv>,
	tell: (live: DurableObjectStub<Live>) => Promise<unknown>,
) {
	try {
		if (!c.env.LIVE) return
		c.executionCtx.waitUntil(
			tell(c.env.LIVE.getByName('live')).catch(logLiveError),
		)
	} catch (error) {
		logLiveError(error)
	}
}

export function logLiveError(error: unknown) {
	console.error(
		JSON.stringify({
			level: 'error',
			event: 'live_error',
			message: error instanceof Error ? error.message : 'unknown',
		}),
	)
}

export function changeIn(result: unknown): Change {
	const { id, version } = (result ?? {}) as Record<string, unknown>
	return typeof id === 'string' && typeof version === 'number'
		? { id, version }
		: {}
}

const READ_ONLY_POSTS = [
	/^\/api\/sync\/documents$/,
	/^\/api\/projects\/[^/]+\/collections\/[^/]+\/query$/,
]

const writes = (method: string, path: string) =>
	method !== 'GET' &&
	method !== 'HEAD' &&
	!READ_ONLY_POSTS.some((pattern) => pattern.test(path))

export const announceWrites = createMiddleware<AppEnv>(async (c, next) => {
	await next()
	const { method, path } = c.req
	if (!writes(method, path) || !c.res.ok) return
	const body = path.startsWith('/api/documents') ? c.res.clone() : undefined
	// The tab that wrote has the result already
	const tab = c.req.header('X-Tab')
	const from = tab ? { user: c.get('user'), tab } : undefined
	tellLive(c, async (live) =>
		live.changed(changeIn(await body?.json().catch(() => null)), from),
	)
})
