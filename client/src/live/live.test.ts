import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createConnection, parse, retryIn, type Socket } from './connection'
import {
	fit,
	initials,
	labelOf,
	presentOn,
	tintOf,
	unexpired,
	type Present,
} from './presence'

const ME = 'me@example.com'

describe('presence', () => {
	const presence = {
		people: [
			{ id: '1', user: 'zed@example.com', page: 'p' },
			{ id: '2', user: 'zed@example.com', page: 'p' },
			{ id: '3', user: ME, page: 'p' },
			{ id: '4', user: 'amy@example.com', page: 'other' },
		],
		agents: [
			{
				user: ME,
				name: 'Claude Code',
				page: 'p',
				mode: 'editing' as const,
				until: 100,
			},
		],
	}

	it('shows one avatar per user, people before agents', () => {
		expect(presentOn(presence, 'p', ME).map(labelOf)).toEqual([
			'You, in another window',
			'zed',
			'Claude Code, for me, editing',
		])
		expect(presentOn(presence, 'nowhere', ME)).toEqual([])
	})

	it('keeps a place for an agent, an editing one first', () => {
		const person = (user: string): Present => ({
			kind: 'person',
			user,
			you: false,
		})
		const agent = (name: string, mode: 'reading' | 'editing'): Present => ({
			kind: 'agent',
			user: ME,
			name,
			mode,
		})
		const [a, b, c, d] = ['a', 'b', 'c', 'd'].map(person) as [
			Present,
			Present,
			Present,
			Present,
		]
		const reads = agent('R', 'reading')
		const edits = agent('E', 'editing')
		expect(fit([a, b, c, d, reads, edits], 3)).toEqual({
			shown: [a, b, edits],
			rest: [c, d, reads],
		})
		expect(fit([a, reads, edits], 2).shown).toEqual([a, edits])
		expect(fit([a, reads, edits, agent('S', 'reading')], 3).shown).toEqual([
			a,
			edits,
			reads,
		])
		expect(fit([a, b, c, d], 3).shown).toEqual([a, b, c])
		expect(fit([a, reads], 3)).toEqual({ shown: [a, reads], rest: [] })
	})

	it('drops agents whose time is up', () => {
		expect(unexpired(presence.agents, 99)).toHaveLength(1)
		expect(unexpired(presence.agents, 100)).toEqual([])
	})

	it('makes initials from the name before the @', () => {
		expect(initials('maarten@example.com')).toBe('M')
		expect(initials('ada.king.lovelace@example.com')).toBe('AK')
		expect(initials('owner')).toBe('O')
	})

	it('gives a user the same colour every time', () => {
		expect(tintOf(ME)).toBe(tintOf(ME))
		const tints = new Set(
			Array.from({ length: 40 }, (_, n) => tintOf(`user${n}@example.com`)),
		)
		expect(tints.size).toBe(5)
	})
})

describe('connection', () => {
	type Fake = Socket & { sent: string[]; closed: boolean }
	const sockets: Fake[] = []
	let user: string | undefined
	let page: string | null
	let hidden: boolean
	const sync = vi.fn()
	let connection: ReturnType<typeof createConnection>

	const socket = () => sockets.at(-1) as Fake
	const says = (message: unknown) =>
		socket().onmessage?.({ data: JSON.stringify(message) })
	const sent = () => socket().sent.filter((data) => data !== 'ping')
	const welcome = () => says({ type: 'hello', user: ME })

	beforeEach(() => {
		vi.useFakeTimers()
		sockets.length = 0
		sync.mockClear()
		user = ME
		page = 'p'
		hidden = false
		connection = createConnection({
			user: () => user,
			page: () => page,
			hidden: () => hidden,
			open: () => {
				const fake: Fake = {
					sent: [],
					closed: false,
					send: (data) => fake.sent.push(data),
					close: () => (fake.closed = true),
					onmessage: null,
					onclose: null,
				}
				sockets.push(fake)
				return fake
			},
			has: ({ id, version }) => id === 'held' && Number(version) <= 3,
			sync,
			frame: (draw) => draw(),
		})
		connection.check()
	})

	afterEach(() => {
		connection.stop()
		vi.useRealTimers()
	})

	it('says where it is once heard, and when that changes', () => {
		expect(sent()).toEqual([])
		welcome()
		connection.navigated()
		page = null
		connection.navigated()
		expect(sent().map((data) => JSON.parse(data).page)).toEqual(['p', null])
	})

	it('reports no page once hidden for a while', () => {
		welcome()
		hidden = true
		connection.visibility()
		vi.advanceTimersByTime(29_000)
		expect(sent()).toHaveLength(1)
		vi.advanceTimersByTime(2000)
		expect(JSON.parse(String(sent()[1])).page).toBeNull()
		hidden = false
		connection.visibility()
		expect(JSON.parse(String(sent()[2])).page).toBe('p')
	})

	it('syncs once for a burst of news, and not for what it has', () => {
		welcome()
		vi.runOnlyPendingTimers()
		sync.mockClear()
		says({ type: 'changed', id: 'held', version: 3 })
		vi.advanceTimersByTime(200)
		expect(sync).not.toHaveBeenCalled()
		says({ type: 'changed', id: 'held', version: 4 })
		says({ type: 'changed', id: 'other', version: 1 })
		says({ type: 'changed' })
		vi.advanceTimersByTime(200)
		expect(sync).toHaveBeenCalledTimes(1)
	})

	it('says nothing to a server that sees another user', () => {
		says({ type: 'hello', user: 'other@example.com' })
		expect(sockets[0]?.closed).toBe(true)
		expect(sent()).toEqual([])
		expect(sync).toHaveBeenCalledTimes(1)
		connection.check()
		connection.navigated()
		expect(sockets).toHaveLength(1)
		vi.advanceTimersByTime(1000)
		expect(sockets).toHaveLength(2)
		says({ type: 'hello', user: 'other@example.com' })
		vi.advanceTimersByTime(1000)
		expect(sockets).toHaveLength(2)
		vi.advanceTimersByTime(1000)
		expect(sockets).toHaveLength(3)
	})

	it('waits longer after being one socket too many', () => {
		welcome()
		socket().onclose?.({ code: 4002 })
		vi.advanceTimersByTime(14_000)
		expect(sockets).toHaveLength(1)
		vi.advanceTimersByTime(16_000)
		expect(sockets).toHaveLength(2)
	})

	it('expires agents by the time left', () => {
		welcome()
		says({
			type: 'agents',
			agents: [{ user: ME, name: 'A', page: 'p', mode: 'reading', left: 5000 }],
		})
		expect(connection.get().agents).toHaveLength(1)
		vi.advanceTimersByTime(5001)
		expect(connection.get().agents).toEqual([])
	})

	it('shows nobody and tries again when the socket is lost', () => {
		welcome()
		says({ type: 'people', people: [{ id: '1', user: 'a', page: 'p' }] })
		socket().onclose?.()
		expect(connection.get().people).toEqual([])
		connection.check()
		expect(sockets).toHaveLength(1)
		vi.advanceTimersByTime(1000)
		expect(sockets).toHaveLength(2)
	})

	it('gives up on a socket that stopped answering', () => {
		welcome()
		vi.advanceTimersByTime(25_000)
		socket().onmessage?.({ data: 'pong' })
		vi.advanceTimersByTime(25_000)
		expect(sockets).toHaveLength(1)
		vi.advanceTimersByTime(25_000)
		expect(sockets[0]?.closed).toBe(true)
		vi.advanceTimersByTime(1000)
		expect(sockets).toHaveLength(2)
	})

	it('closes when signed out, and reconnects for another user', () => {
		user = undefined
		connection.check()
		expect(socket().closed).toBe(true)
		vi.advanceTimersByTime(60_000)
		expect(sockets).toHaveLength(1)
		user = 'other@example.com'
		connection.check()
		expect(sockets).toHaveLength(2)
	})

	it('reads only messages it knows', () => {
		expect(parse('pong')).toBeUndefined()
		expect(parse('{"type":"carets"}')).toBeUndefined()
		expect(parse('null')).toBeUndefined()
		expect(parse('{"type":"people"}')).toBeUndefined()
		expect(parse('{"type":"changed"}')).toEqual({ type: 'changed' })
	})

	it('backs off up to half a minute', () => {
		expect(retryIn(0, 1)).toBe(1000)
		expect(retryIn(3, 0)).toBe(4000)
		expect(retryIn(20, 1)).toBe(30_000)
	})
})
