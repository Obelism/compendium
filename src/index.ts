import { Hono } from 'hono'
import { api } from './app/api'
import {
	refuseForeignOrigin,
	requireExpectedUser,
	requireSameOrigin,
	requireUser,
} from './app/auth'
import { securityHeaders } from './app/headers'
import { serveMcp } from './app/mcp'
import { announceWrites, serveLive } from './app/live-requests'
import { returnPath } from './app/signin'
import type { AppEnv } from './app/types'
import { ServiceError } from './service/errors'

const app = new Hono<AppEnv>()

app.use('*', securityHeaders)

app.onError((error, c) => {
	if (error instanceof ServiceError) return c.json(error.toJSON(), error.status)
	console.error(
		JSON.stringify({
			level: 'error',
			event: 'unhandled_error',
			message: error.message,
		}),
	)
	return c.json({ error: 'internal', message: 'Internal error' }, 500)
})

// before the auth middleware so it stays unauthenticated
app.get('/api/health', (c) => c.json({ ok: true }))

app.use('*', requireUser)

app.all('/mcp', refuseForeignOrigin, serveMcp)

app.use('/api/*', requireSameOrigin)
app.use('/api/*', requireExpectedUser)
app.use('/api/*', announceWrites)
app.get('/api/live', serveLive)
app.route('/api', api)

// Access signs the request in before it gets here. The app's service worker
// leaves this path alone, so a signed out page can reach it
app.get('/signin', (c) => c.redirect(returnPath(c.req.query('to'))))

app.get('/manifest.webmanifest', async (c) => {
	// Without conditional headers, as the name is not the file's
	const file = await c.env.ASSETS.fetch(new Request(c.req.url))
	if (!file.ok) return file
	const name = c.env.INSTANCE_NAME
	const manifest = {
		...(await file.json<object>()),
		name,
		// What fits under a home screen icon
		short_name: name.length <= 12 ? name : 'Compendium',
	}
	return c.body(JSON.stringify(manifest), 200, {
		'Content-Type': 'application/manifest+json',
	})
})

app.get('*', (c) => {
	const { path } = c.req
	if (path === '/sw.js' || path.startsWith('/assets/')) {
		return c.env.ASSETS.fetch(c.req.raw)
	}
	// The client routes every other path
	const url = new URL('/index.html', c.req.url)
	const headers = new Headers(c.req.raw.headers)
	// A 304 would leave the browser a page whose nonce no longer matches
	headers.delete('If-None-Match')
	headers.delete('If-Modified-Since')
	return c.env.ASSETS.fetch(new Request(url, { headers }))
})

export { Live } from './app/live'

export default app
