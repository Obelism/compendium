import { exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'

const ORIGIN = 'http://localhost'

async function api<T = Record<string, unknown>>(
	path: string,
	method = 'GET',
	body?: unknown,
) {
	const res = await exports.default.fetch(`${ORIGIN}/api${path}`, {
		method,
		headers: {
			Host: 'localhost',
			Origin: ORIGIN,
			'Content-Type': 'application/json',
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	})
	return { status: res.status, headers: res.headers, data: await res.json<T>() }
}

describe('HTTP API', () => {
	it('covers a document round trip with a 409 on conflict', async () => {
		await api('/projects', 'POST', { name: 'Api demo' })
		const created = await api<{ id: string }>('/documents', 'POST', {
			project: 'api-demo',
			title: 'Hello',
			body: 'world',
		})
		expect(created.status).toBe(201)
		const { id } = created.data
		await api(`/documents/${id}`, 'PATCH', { base_version: 1, title: 'Hi' })
		const stale = await api(`/documents/${id}`, 'PATCH', {
			base_version: 1,
			title: 'No',
		})
		expect(stale.status).toBe(409)
		expect(stale.data).toMatchObject({ current_version: 2 })

		const restored = await api(`/documents/${id}/revisions/1/restore`, 'POST', {
			base_version: 2,
		})
		expect(restored.data).toMatchObject({ version: 3, title: 'Hello' })

		const hits = await api<{ results: unknown[] }>(
			'/search?q=world&project=api-demo',
		)
		expect(hits.data.results).toHaveLength(1)
		const tree = await api<{ documents: unknown[] }>('/projects/api-demo/tree')
		expect(tree.data.documents).toHaveLength(1)
	})

	it('sends security headers and typed errors', async () => {
		const res = await api('/documents/nope')
		expect(res.status).toBe(404)
		expect(res.data).toMatchObject({ error: 'not_found' })
		expect(res.headers.get('content-security-policy')).toContain(
			"frame-ancestors 'none'",
		)
		expect(res.headers.get('x-content-type-options')).toBe('nosniff')
		const app = await exports.default.fetch(`${ORIGIN}/p/anything`, {
			headers: { Host: 'localhost' },
		})
		expect(app.status).toBe(200)
		expect(app.headers.get('content-security-policy')).toContain(
			"script-src 'self'",
		)
	})

	it('gives each page its own style nonce', async () => {
		const page = async (headers: Record<string, string> = {}) => {
			const res = await exports.default.fetch(`${ORIGIN}/p/anything`, {
				headers: { Host: 'localhost', ...headers },
			})
			const csp = res.headers.get('content-security-policy') ?? ''
			const nonce = /style-src 'self' 'nonce-([^']+)'/.exec(csp)?.[1]
			return { res, csp, nonce, html: await res.text() }
		}
		const first = await page()
		expect(first.nonce).toHaveLength(24)
		expect(first.html).toContain(`content="${first.nonce}"`)
		expect(first.csp).toContain("script-src 'self';")
		expect(first.res.headers.get('etag')).toBeNull()
		const second = await page({ 'If-None-Match': '*' })
		expect(second.res.status).toBe(200)
		expect(second.nonce).not.toBe(first.nonce)
		const json = await api('/documents/nope')
		expect(json.headers.get('content-security-policy')).not.toContain('nonce-')
	})

	it('rejects oversized requests', async () => {
		const res = await api('/documents', 'POST', {
			body: 'x'.repeat(3 * 1024 * 1024),
		})
		expect(res.status).toBe(413)
	})
})
