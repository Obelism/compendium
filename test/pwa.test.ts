import { env } from 'cloudflare:workers'
import { describe, expect, it, vi } from 'vitest'
import { returnPath } from '../src/app/signin'
import app from '../src/index'

vi.spyOn(console, 'error').mockImplementation(() => {})

const locked = { DEV_USER_EMAIL: '' }

const call = async (path: string, vars: Partial<Env> = {}) =>
	app.request(`http://localhost${path}`, {}, { ...env, ...vars })

describe('the service worker and manifest', () => {
	it('serves the worker as a script, not as the app', async () => {
		const response = await call('/sw.js')
		expect(response.status).toBe(200)
		expect(response.headers.get('Content-Type')).toContain('javascript')
		expect(response.headers.get('Cache-Control')).toBe('no-store')
		expect(await response.text()).toContain('// stands in for the worker')
	})

	it('names the manifest after the instance', async () => {
		const response = await call('/manifest.webmanifest', {
			INSTANCE_NAME: 'Acme Compendium',
		} as Partial<Env>)
		expect(response.headers.get('Content-Type')).toBe(
			'application/manifest+json',
		)
		expect(await response.json()).toMatchObject({
			name: 'Acme Compendium',
			short_name: 'Compendium',
			start_url: '/',
		})
	})

	it.each(['/sw.js', '/manifest.webmanifest', '/signin?to=/d/x'])(
		'needs a sign-in for %s',
		async (path) => {
			expect((await call(path, locked)).status).toBe(403)
		},
	)

	it('lets the page load them and nothing more', async () => {
		const csp = (await call('/')).headers.get('Content-Security-Policy')
		expect(csp).toContain("default-src 'none'")
		expect(csp).toContain("manifest-src 'self'")
		expect(csp).toContain("worker-src 'self'")
		expect(csp).toContain("script-src 'self';")
	})
})

describe('signing in', () => {
	it('sends the signed in back to where they were', async () => {
		const response = await call('/signin?to=%2Fd%2Fabc%3Fq%3D1%23h')
		expect(response.status).toBe(302)
		expect(response.headers.get('Location')).toBe('/d/abc?q=1#h')
	})

	it.each([
		undefined,
		'',
		'd/abc',
		'//evil.example',
		'///evil.example',
		'/\\evil.example',
		'\\/evil.example',
		'/\t/evil.example',
		'/\n/evil.example',
		'/..//evil.example',
		'/.//evil.example',
		'/%2e%2e//evil.example',
		'/%2F%2Fevil.example',
		'/%5Cevil.example',
		'https://evil.example',
		'javascript:alert(1)',
		' //evil.example',
		'//%',
		'//[',
	])('never leaves this origin for %j', (to) => {
		expect(returnPath(to)).toBe('/')
	})

	it.each([
		'%2F%2Fevil.example',
		'%252F%252Fevil.example',
		'%2F%5Cevil.example',
		'https%3A%2F%2Fevil.example',
		'%2F%2F%25',
	])('refuses %s in the address', async (to) => {
		const location = (await call(`/signin?to=${to}`)).headers.get('Location')
		expect(location).toBe('/')
	})

	it.each(['/', '/p/a-b/c/x', '/guides/writing', '/a//b', '/?q=//x'])(
		'keeps %s',
		(to) => {
			expect(returnPath(to)).toBe(to)
		},
	)
})
