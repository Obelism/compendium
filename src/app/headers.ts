import { createMiddleware } from 'hono/factory'
import type { AppEnv } from './types'

const csp = (nonce?: string) =>
	[
		"default-src 'none'",
		"script-src 'self'",
		// CodeMirror injects its styles, allowed by the page's nonce
		nonce ? `style-src 'self' 'nonce-${nonce}'` : "style-src 'self'",
		"img-src 'self' data:",
		"font-src 'self'",
		"connect-src 'self'",
		"manifest-src 'self'",
		"worker-src 'self'",
		"base-uri 'none'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join('; ')

const newNonce = () =>
	btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(18))))

function withNonce(response: Response, nonce: string) {
	const page = new HTMLRewriter()
		.on('meta[name="csp-nonce"]', {
			element: (meta) => {
				meta.setAttribute('content', nonce)
			},
		})
		.transform(response)
	// They describe the file, not this copy of it
	for (const name of ['Content-Length', 'ETag', 'Last-Modified'])
		page.headers.delete(name)
	return page
}

export const securityHeaders = createMiddleware<AppEnv>(async (c, next) => {
	await next()
	// ASSETS responses have immutable headers
	let response = new Response(c.res.body, c.res)
	const html = response.headers.get('Content-Type')?.startsWith('text/html')
	const nonce = html ? newNonce() : undefined
	if (nonce) response = withNonce(response, nonce)
	// Unset first, or Hono merges the old headers back in
	c.res = undefined
	c.res = response
	const headers = c.res.headers
	headers.set('Content-Security-Policy', csp(nonce))
	headers.set('X-Content-Type-Options', 'nosniff')
	headers.set('Referrer-Policy', 'same-origin')
	headers.set('X-Robots-Tag', 'noindex, nofollow')
	if (!c.req.path.startsWith('/assets/')) {
		headers.set('Cache-Control', 'no-store')
	}
})
