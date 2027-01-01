import { env } from 'cloudflare:workers'
import { exportJWK, generateKeyPair, createLocalJWKSet, SignJWT } from 'jose'
import { describe, expect, it, vi } from 'vitest'
import { verifyAccessToken } from '../src/app/auth'
import app from '../src/index'

vi.spyOn(console, 'error').mockImplementation(() => {})

const locked = {
	DEV_USER_EMAIL: '',
	ACCESS_TEAM_DOMAIN: '',
	ACCESS_AUD: '',
}

const trusted = {
	...locked,
	AUTH_MODE: 'trusted',
	APP_ORIGINS: 'http://kb.local:8420, https://kb.example.com',
}

type Options = {
	method?: string
	headers?: Record<string, string>
	body?: unknown
}

async function call(
	vars: Partial<Env>,
	url: string,
	{ method = 'GET', headers = {}, body }: Options = {},
) {
	return app.request(
		url,
		{
			method,
			headers: {
				Host: new URL(url).host,
				'Content-Type': 'application/json',
				...headers,
			},
			...(body !== undefined && { body: JSON.stringify(body) }),
		},
		{ ...env, ...vars },
	)
}

async function documentUrl(vars: Partial<Env>, url: string) {
	const res = await call(vars, url, {
		method: 'POST',
		headers: {
			Accept: 'application/json, text/event-stream',
			'MCP-Protocol-Version': '2025-06-18',
		},
		body: {
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: {
				name: 'create_document',
				arguments: {
					project: 'auth-urls',
					folder: 'Strategy',
					title: 'Linked',
					body: '',
				},
			},
		},
	})
	const text = await res.text()
	return /\\"url\\":\\"([^\\]+)/.exec(text)?.[1] ?? text
}

const PATHS = [
	'/',
	'/api/me',
	'/api/projects',
	'/api/sync',
	'/mcp',
	'/assets/x.js',
]

async function statuses(vars: Partial<Env>, origin: string) {
	return Promise.all(
		PATHS.map(async (path) => (await call(vars, origin + path)).status),
	)
}

describe('access mode', () => {
	it('fails closed without configuration, on every route but health', async () => {
		expect(await statuses(locked, 'https://kb.example.com')).toEqual(
			PATHS.map(() => 403),
		)
		const health = await call(locked, 'https://kb.example.com/api/health')
		expect(health.status).toBe(200)
	})

	it('refuses a missing or forged token', async () => {
		const vars = {
			...locked,
			ACCESS_TEAM_DOMAIN: 'https://team.example.com',
			ACCESS_AUD: 'aud',
		}
		expect((await call(vars, 'https://kb.example.com/api/me')).status).toBe(403)
	})

	it('treats an unknown mode as closed', async () => {
		const vars = { ...trusted, AUTH_MODE: 'open' }
		expect((await call(vars, 'http://kb.local:8420/api/me')).status).toBe(403)
	})

	it('uses the dev user on localhost only', async () => {
		const vars = { AUTH_MODE: 'access', APP_ORIGINS: '' }
		expect((await call(vars, 'http://localhost/api/me')).status).toBe(200)
		expect((await call(vars, 'https://kb.example.com/api/me')).status).toBe(403)
		const deployed = { ...vars, APP_ORIGINS: 'https://kb.example.com' }
		expect((await call(deployed, 'http://localhost/api/me')).status).toBe(403)
	})

	it('verifies issuer, audience and email', async () => {
		const { publicKey, privateKey } = await generateKeyPair('RS256')
		const keys = createLocalJWKSet({ keys: [await exportJWK(publicKey)] })
		const sign = (claims: object, audience = 'aud') =>
			new SignJWT({ ...claims })
				.setProtectedHeader({ alg: 'RS256' })
				.setIssuer('https://team.example.com')
				.setAudience(audience)
				.setExpirationTime('1m')
				.sign(privateKey)
		const options = {
			teamDomain: 'https://team.example.com',
			audience: 'aud',
			keys,
		}
		const email = 'a@example.com'
		expect(await verifyAccessToken(await sign({ email }), options)).toEqual({
			email,
		})
		expect(
			await verifyAccessToken(await sign({ email }, 'other'), options),
		).toBeNull()
		expect(await verifyAccessToken(await sign({}), options)).toBeNull()
	})
})

describe('trusted mode', () => {
	const origin = 'http://kb.local:8420'

	it('acts as the owner on a listed host', async () => {
		const me = await call(trusted, `${origin}/api/me`)
		expect(await me.json()).toMatchObject({ user: 'owner' })
		const named = await call(
			{ ...trusted, OWNER_NAME: 'sam' },
			'https://kb.example.com/api/me',
		)
		expect(await named.json()).toMatchObject({ user: 'sam' })
	})

	it('builds document urls from the origin of the Host', async () => {
		const project = await call(trusted, `${origin}/api/projects`, {
			method: 'POST',
			headers: { Origin: origin },
			body: { name: 'Urls', slug: 'auth-urls' },
		})
		expect(project.status).toBe(201)
		expect(await documentUrl(trusted, `${origin}/mcp`)).toMatch(
			/^http:\/\/kb\.local:8420\/d\//,
		)
		// TLS ends at the proxy, so the request says http
		expect(await documentUrl(trusted, 'http://kb.example.com/mcp')).toMatch(
			/^https:\/\/kb\.example\.com\/d\//,
		)
		const access = { AUTH_MODE: 'access', APP_ORIGINS: '' }
		expect(await documentUrl(access, 'http://localhost/mcp')).toMatch(
			/^http:\/\/localhost\/d\//,
		)
		const elsewhere = {
			...access,
			APP_ORIGINS: 'http://localhost:8420, http://localhost:8421',
		}
		expect(await documentUrl(elsewhere, 'http://localhost/mcp')).toMatch(
			/^http:\/\/localhost:8420\/d\//,
		)
	})

	it('refuses other hosts and names APP_ORIGINS', async () => {
		for (const host of ['evil.example.com', 'kb.local', 'kb.local:1', 'a b']) {
			const res = await call(trusted, `${origin}/api/me`, {
				headers: { Host: host },
			})
			expect(res.status, host).toBe(403)
			expect(await res.text()).toContain('APP_ORIGINS')
		}
		expect(await statuses(trusted, 'http://evil.example.com')).toEqual(
			PATHS.map(() => 403),
		)
	})

	it('refuses everything without APP_ORIGINS', async () => {
		for (const APP_ORIGINS of ['', 'nonsense', 'file:///x']) {
			const vars = { ...trusted, APP_ORIGINS }
			expect((await call(vars, `${origin}/api/me`)).status).toBe(403)
		}
	})

	it('needs a listed Origin for API writes', async () => {
		const create = (headers: Record<string, string>) =>
			call(trusted, `${origin}/api/projects`, {
				method: 'POST',
				headers,
				body: { name: `T ${crypto.randomUUID()}` },
			})
		expect((await create({})).status).toBe(403)
		for (const bad of [
			'http://evil.example.com',
			'https://kb.local:8420',
			'http://kb.local',
			'null',
		]) {
			const res = await create({ Origin: bad })
			expect(res.status, bad).toBe(403)
			expect(await res.text()).toContain('APP_ORIGINS')
		}
		expect((await create({ Origin: origin })).status).toBe(201)
		expect((await create({ Origin: 'https://kb.example.com' })).status).toBe(
			201,
		)
	})

	it('reads synced documents only for a user on a listed Origin', async () => {
		const read = (
			vars: Partial<Env>,
			url: string,
			headers: Record<string, string>,
		) => call(vars, url, { method: 'POST', headers, body: { ids: [] } })
		const url = `${origin}/api/sync/documents`
		expect((await read(trusted, url, { Origin: origin })).status).toBe(200)
		expect((await read(trusted, url, {})).status).toBe(403)
		const foreign = { Origin: 'http://evil.example.com' }
		expect((await read(trusted, url, foreign)).status).toBe(403)
		const remote = 'https://kb.example.com/api/sync/documents'
		const own = { Origin: 'https://kb.example.com' }
		expect((await read(locked, remote, own)).status).toBe(403)
	})

	it('refuses a foreign Origin on /mcp, in both modes', async () => {
		const ping = (vars: Partial<Env>, url: string, origin?: string) =>
			call(vars, url, {
				method: 'POST',
				headers: {
					Accept: 'application/json, text/event-stream',
					...(origin !== undefined && { Origin: origin }),
				},
				body: { jsonrpc: '2.0', id: 1, method: 'ping' },
			})
		const local = { AUTH_MODE: 'access', APP_ORIGINS: '' }
		for (const [vars, base] of [
			[trusted, origin],
			[local, 'http://localhost'],
		] as const) {
			expect((await ping(vars, `${base}/mcp`)).status).toBe(200)
			expect((await ping(vars, `${base}/mcp`, base)).status).toBe(200)
			for (const bad of ['http://evil.example.com', 'null', `${base}0`]) {
				const res = await ping(vars, `${base}/mcp`, bad)
				expect(res.status, bad).toBe(403)
			}
		}
	})
})
