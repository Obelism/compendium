// What whole components render, without a DOM
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

const page = vi.hoisted(() => {
	const location = {
		pathname: '/p/nope',
		search: '',
		hash: '',
		href: 'https://kb.example.com/p/nope',
	}
	Object.assign(globalThis, {
		location,
		history: { state: null },
		addEventListener: () => {},
		document: { addEventListener: () => {}, visibilityState: 'visible' },
		matchMedia: () => ({ matches: false, addEventListener: () => {} }),
	})
	vi.stubGlobal('navigator', { userAgent: '' })
	return {
		location,
		state: {
			copy: { projects: [], folders: [], collections: [] },
			synced: false,
			error: 'Request failed (500)',
		} as Record<string, unknown>,
	}
})

// The server render has no subscriptions
vi.mock('react', async (original) => ({
	...(await original<typeof import('react')>()),
	useSyncExternalStore: (_: unknown, read: () => unknown) => read(),
}))

vi.mock('./local', () => ({
	local: {
		sync: () => {},
		state: page.state,
		put: () => {},
		subscribe: () => () => {},
	},
	useCopy: () => undefined,
	missed: () => false,
	useLocal: (select: (state: unknown) => unknown) => select(page.state),
	useView: () => undefined,
	useMe: () => undefined,
	refresh: () => {},
	holds: () => {},
	signOut: () => {},
	askOthers: () => {},
}))

describe('a sync that fails with a copy held', () => {
	it('says a project is unavailable, and offers to try again', async () => {
		const { App } = await import('./App')
		const html = renderToStaticMarkup(createElement(App))
		expect(html).toContain('Page unavailable')
		expect(html).toContain('Request failed (500)')
		expect(html).toContain('Try again')
	})
})

describe('the sign-in link', () => {
	it('stays on this app whatever the path looks like', async () => {
		page.location.pathname = '//evil.example.com/x'
		const { setSignedOut } = await import('./api')
		setSignedOut(true)
		const { SignedOut } = await import('./session')
		const html = renderToStaticMarkup(createElement(SignedOut))
		expect(html).toContain('href="/signin?to=%2F%2Fevil.example.com%2Fx"')
	})
})
