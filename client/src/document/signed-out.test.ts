import { afterEach, expect, it, vi } from 'vitest'
import { api, isSignedOut, type Doc } from '../api'
import { Store, type Backend } from './store'

afterEach(() => {
	vi.unstubAllGlobals()
	vi.useRealTimers()
})

const answer = (response: { status?: number; type?: string; body?: string }) =>
	vi.stubGlobal('fetch', async () =>
		response.type
			? { type: response.type, status: 0, ok: false, json: async () => null }
			: new Response(response.body, { status: response.status }),
	)

it.each([
	['Access', { status: 401, body: '{"err":"unauthorized"}' }],
	['a redirect', { type: 'opaqueredirect' as const }],
	['a sign-in page', { status: 200, body: '<html>' }],
	['a plain refusal', { status: 403, body: 'Forbidden' }],
	['our own', { status: 403, body: '{"error":"unauthenticated"}' }],
])('takes %s to mean signed out', async (_, response) => {
	answer(response)
	await expect(api('/me')).rejects.toMatchObject({
		status: 401,
		code: 'signed_out',
	})
	expect(isSignedOut()).toBe(true)
	answer({ status: 200, body: '{}' })
	await api('/me')
	expect(isSignedOut()).toBe(false)
})

it('keeps text to save while signed out, and saves it after', async () => {
	vi.useFakeTimers()
	const doc = {
		id: 'a',
		title: 'T',
		version: 1,
		body: '',
		tags: [],
		properties: {},
	} as unknown as Doc
	let out = true
	const store = new Store({
		patch: async (_, { body }) => {
			answer(out ? { status: 401, body: '{}' } : { status: 200, body: '{}' })
			await api('/x')
			return { ...doc, version: 2, body: body as string }
		},
	} as Backend)
	const session = store.open(doc)
	session.attach()
	session.edit({ body: 'typed' })
	await vi.advanceTimersByTimeAsync(60_000)
	expect(session.state).toMatchObject({ phase: 'retrying', pending: true })
	expect(session.state.draft.body).toBe('typed')
	out = false
	await vi.advanceTimersByTimeAsync(60_000)
	expect(session.state).toMatchObject({ phase: 'idle', pending: false })
})

it('says who typed what it writes, and keeps text another user may not save', async () => {
	vi.useFakeTimers()
	const doc = {
		id: 'a',
		title: 'T',
		version: 1,
		body: '',
		tags: [],
		properties: {},
	} as unknown as Doc
	let user = 'a@example.com'
	const sent: string[] = []
	vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
		const expected = (init.headers as Record<string, string>)['X-Expected-User']
		sent.push(expected as string)
		return expected === encodeURIComponent(user)
			? new Response(JSON.stringify({ ...doc, version: 2, body: 'typed' }))
			: new Response('{"error":"other_user"}', { status: 401 })
	})
	const store = new Store(
		{
			patch: (_, body, by) => api('/documents/a', 'PATCH', body, { user: by }),
			get: async () => doc,
			source: async () => undefined,
			revision: async () => doc,
		} as Partial<Backend> as Backend,
		() => {},
		() => user,
	)
	const session = store.open(doc)
	session.attach()
	session.edit({ body: 'typed' })
	user = 'b@example.com'
	await vi.advanceTimersByTimeAsync(60_000)
	expect(new Set(sent)).toEqual(new Set(['a%40example.com']))
	expect(session.state).toMatchObject({ phase: 'retrying', pending: true })
	expect(session.heldFrom(user)).toBe(true)
	expect(isSignedOut()).toBe(false)

	user = 'a@example.com'
	await vi.advanceTimersByTimeAsync(60_000)
	expect(session.state).toMatchObject({ phase: 'idle', pending: false })

	session.edit({ body: 'more' })
	user = 'b@example.com'
	await vi.advanceTimersByTimeAsync(2000)
	const abandoned = session.abandon()
	await vi.advanceTimersByTimeAsync(0)
	await abandoned
	expect(session.state).toMatchObject({ phase: 'idle', pending: false })
	expect(session.state.draft.body).toBe('typed')
})
