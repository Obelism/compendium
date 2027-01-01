import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Seen } from './connection'
import {
	createFollow,
	GONE_AFTER,
	NOTE_FOR,
	OFFLINE_AFTER,
	takesOver,
	targetOf,
	type Port,
} from './follow'

const pos = (at: number) => ({ at, before: 0, after: 0 })

const person = (id: string, page: string, rank: number, at?: number): Seen => ({
	id,
	user: 'ada',
	page,
	rank,
	caret: at === undefined ? null : { anchor: pos(at), head: pos(at) },
	top: pos(1),
})

describe('target', () => {
	it('is the tab used last, its caret or else its top', () => {
		const seen = [person('a', 'one', 3, 7), person('b', 'two', 2)]
		expect(targetOf(seen, 'ada')).toEqual({
			page: 'one',
			pos: pos(7),
			reading: false,
		})
		expect(targetOf([seen[0] as Seen, person('b', 'two', 4)], 'ada')).toEqual({
			page: 'two',
			pos: pos(1),
			reading: true,
		})
		expect(targetOf(seen, 'bob')).toBeUndefined()
	})
})

describe('own input', () => {
	it('takes over, except on the controls and for modifiers', () => {
		expect(takesOver(undefined, false)).toBe(true)
		expect(takesOver('a', false)).toBe(true)
		expect(takesOver('Shift', false)).toBe(false)
		expect(takesOver('Tab', false)).toBe(false)
		expect(takesOver('Enter', true)).toBe(false)
		expect(takesOver(undefined, true)).toBe(false)
		expect(takesOver('Escape', true)).toBe(true)
	})
})

describe('following', () => {
	let seen: Seen[]
	let path: string
	let online: boolean
	let port: Port & { shown: [number, boolean][]; cancelled: number }
	let follow: ReturnType<typeof createFollow>

	const editorOf = (page: string) => {
		port = {
			page,
			shown: [],
			cancelled: 0,
			offset: ({ at }) => at,
			reveal: (at, reading) => {
				port.shown.push([at, reading])
				return () => port.cancelled++
			},
		}
		return follow.attach(port)
	}

	beforeEach(() => {
		vi.useFakeTimers()
		path = '/d/one'
		online = true
		seen = [person('a', 'one', 1, 7)]
		follow = createFollow({
			seen: () => seen,
			online: () => online,
			path: () => path,
			go: (to) => {
				path = to
				follow.navigated()
			},
			name: (user) => user,
		})
	})

	afterEach(() => vi.useRealTimers())

	it('shows where they are, and again only once they move', () => {
		editorOf('one')
		follow.toggle('ada')
		follow.check()
		expect(port.shown).toEqual([[7, false]])
		seen = [person('a', 'one', 2, 20)]
		follow.check()
		expect(port.shown).toEqual([
			[7, false],
			[20, false],
		])
	})

	it('goes to their page, then shows them once its editor is there', () => {
		const detach = editorOf('one')
		follow.toggle('ada')
		seen = [person('a', 'two', 2)]
		follow.check()
		expect(path).toBe('/d/two')
		expect(follow.get().user).toBe('ada')
		detach()
		editorOf('two')
		expect(port.shown).toEqual([[1, true]])
	})

	it('stops when toggled off, and when the viewer goes elsewhere', () => {
		editorOf('one')
		follow.toggle('ada')
		follow.toggle('ada')
		expect(follow.get()).toEqual({ user: null, note: null })
		expect(port.cancelled).toBe(1)
		follow.toggle('ada')
		path = '/'
		follow.navigated()
		expect(follow.get().user).toBeNull()
	})

	it('waits a little for one who is gone, then says so', () => {
		follow.toggle('ada')
		const [here] = seen
		seen = []
		follow.check()
		vi.advanceTimersByTime(GONE_AFTER - 1)
		seen = [here as Seen]
		follow.check()
		vi.advanceTimersByTime(GONE_AFTER)
		expect(follow.get().user).toBe('ada')
		seen = []
		follow.check()
		vi.advanceTimersByTime(GONE_AFTER)
		expect(follow.get()).toEqual({
			user: null,
			note: 'Stopped following: ada left the page',
		})
		vi.advanceTimersByTime(NOTE_FOR)
		expect(follow.get().note).toBeNull()
	})

	it('waits longer for its own connection, and does not blame them', () => {
		follow.toggle('ada')
		const [here] = seen
		online = false
		seen = []
		follow.check()
		vi.advanceTimersByTime(GONE_AFTER * 2)
		expect(follow.get().user).toBe('ada')
		// Back, and the list of people not yet
		online = true
		follow.check()
		seen = [here as Seen]
		follow.check()
		vi.advanceTimersByTime(OFFLINE_AFTER)
		expect(follow.get().user).toBe('ada')
		online = false
		follow.check()
		vi.advanceTimersByTime(OFFLINE_AFTER)
		expect(follow.get().note).toBe('Stopped following: no connection')
	})

	it('knows which pages it opened itself', () => {
		expect(follow.brought()).toBe(false)
		follow.toggle('ada')
		seen = [person('a', 'two', 2)]
		follow.check()
		expect(follow.brought()).toBe(true)
		path = '/'
		follow.navigated()
		expect(follow.brought()).toBe(false)
	})

	it('gives up rather than chase from page to page', () => {
		follow.toggle('ada')
		for (let i = 0; i < 20; i++) {
			seen = [person('a', i % 2 ? 'one' : 'two', i + 2)]
			follow.check()
		}
		expect(follow.get().user).toBeNull()
	})
})
