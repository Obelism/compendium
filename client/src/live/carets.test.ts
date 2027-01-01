import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { RENEW_AFTER, type Where } from '../../../src/app/live-types'
import {
	CARET_EVERY,
	createConnection,
	SCROLL_OF,
	type Socket,
} from './connection'

const at = (n: number) => ({ at: n, before: 0, after: 0 })
const where = (n: number): Where => ({
	caret: { anchor: at(n), head: at(n) },
	top: at(0),
})

describe('telling where this tab is', () => {
	let sent: Record<string, unknown>[]
	let sockets: (Socket & { closed: boolean; sent: Record<string, unknown>[] })[]
	let socket: Socket
	let frames: (() => void)[]
	const sync = vi.fn()
	let mine: Where | null
	let page: string
	const read = vi.fn(() => mine)
	let connection: ReturnType<typeof createConnection>

	const says = (message: unknown) =>
		socket.onmessage?.({ data: JSON.stringify(message) })
	const carets = () => sent.filter((one) => one.type === 'caret')
	const person = (id: string, on = 'p') => ({ id, user: id, page: on })
	const here = (...ids: string[]) =>
		says({ type: 'people', people: ids.map((id) => person(id)) })
	const move = (n: number) => {
		mine = where(n)
		connection.looked()
	}
	const heads = () => carets().map((one) => (one as Where).caret?.head.at)

	beforeEach(() => {
		vi.useFakeTimers()
		socket = undefined as unknown as Socket
		sent = []
		sockets = []
		frames = []
		sync.mockClear()
		mine = where(1)
		page = 'p'
		read.mockClear()
		connection = createConnection({
			user: () => 'me',
			page: () => page,
			hidden: () => false,
			open: () => {
				const fake: (typeof sockets)[number] = {
					closed: false,
					sent: [],
					send: (data) => {
						if (data === 'ping') return
						fake.sent.push(JSON.parse(data))
						sent.push(JSON.parse(data))
					},
					close: () => (fake.closed = true),
					onmessage: null,
					onclose: null,
				}
				sockets.push(fake)
				socket ??= fake
				return fake
			},
			has: () => false,
			sync,
			frame: (draw) => frames.push(draw),
		})
		connection.check()
		says({ type: 'hello', user: 'me' })
		connection.look('p', read)
	})

	afterEach(() => {
		connection.stop()
		vi.useRealTimers()
	})

	it('neither reads nor sends while alone', () => {
		says({ type: 'people', people: [person('a', 'elsewhere')] })
		move(2)
		vi.advanceTimersByTime(1000)
		expect(read).not.toHaveBeenCalled()
		expect(carets()).toEqual([])
	})

	it('tells a newcomer at once', () => {
		here('a')
		expect(heads()).toEqual([1])
		vi.advanceTimersByTime(1000)
		here('a', 'b')
		expect(heads()).toEqual([1, 1])
		vi.advanceTimersByTime(1000)
		here('a', 'b')
		expect(heads()).toEqual([1, 1])
	})

	it('sends at most so often, and always the last state', () => {
		here('a')
		for (const n of [2, 3, 4]) move(n)
		expect(heads()).toEqual([1])
		vi.advanceTimersByTime(CARET_EVERY)
		expect(heads()).toEqual([1, 4])
		vi.advanceTimersByTime(1000)
		expect(heads()).toEqual([1, 4])
	})

	it('sends only what changed', () => {
		here('a')
		vi.advanceTimersByTime(1000)
		move(1)
		expect(heads()).toEqual([1])
	})

	it('says nothing about another page than it is on', () => {
		page = 'q'
		connection.navigated()
		says({ type: 'people', people: [person('a', 'q')] })
		move(2)
		expect(carets()).toEqual([])
	})

	it('keeps what others say, and forgets it with them', () => {
		const heard = vi.fn()
		connection.watchPlaces(heard)
		says({ type: 'caret', id: 'a', ...where(5) })
		expect(connection.seen()).toEqual([])
		here('a', 'b')
		says({ type: 'caret', id: 'a', ...where(5) })
		const [a, b] = connection.seen()
		expect(a?.caret?.head.at).toBe(5)
		expect(a?.rank).toBeGreaterThan(b?.rank ?? 0)
		frames.splice(0).forEach((draw) => draw())
		expect(heard).toHaveBeenCalledTimes(2)
		here('b')
		expect(connection.seen().map((one) => one.id)).toEqual(['b'])
		socket.onclose?.()
		expect(connection.seen()).toEqual([])
	})

	it('ranks by their own doing, and not by what drifted', () => {
		here('a', 'b')
		const latest = () =>
			connection.seen().sort((x, y) => y.rank - x.rank)[0]?.id
		expect(latest()).toBe('b')
		says({ type: 'caret', id: 'a', ...where(5), acted: false })
		expect(connection.seen()[0]?.caret?.head.at).toBe(5)
		expect(latest()).toBe('b')
		says({ type: 'caret', id: 'a', ...where(6) })
		expect(latest()).toBe('a')
	})

	it('draws a flood of carets once a frame', () => {
		here('a')
		const heard = vi.fn()
		connection.watchPlaces(heard)
		for (let n = 0; n < 50; n++) says({ type: 'caret', id: 'a', ...where(n) })
		expect(heard).not.toHaveBeenCalled()
		expect(frames).toHaveLength(1)
		frames.splice(0)[0]?.()
		expect(heard).toHaveBeenCalledTimes(1)
		expect(connection.seen()[0]?.caret?.head.at).toBe(49)
	})

	it('says whether it was their own doing', () => {
		here('a')
		const last = () => carets().at(-1)
		const after = (act: () => void) => {
			vi.advanceTimersByTime(SCROLL_OF * 2)
			act()
			vi.advanceTimersByTime(CARET_EVERY)
		}
		after(() => move(2))
		expect(last()?.acted).toBe(false)
		after(() => {
			mine = where(3)
			connection.looked(true)
		})
		expect(last()?.acted).toBe(true)
		after(() => {
			mine = where(4)
			connection.scrolled()
		})
		expect(last()?.acted).toBe(false)
		after(() => {
			connection.input()
			mine = where(5)
			connection.scrolled()
		})
		expect(last()?.acted).toBe(true)
		after(() => connection.focused())
		expect(sent.filter((one) => one.type === 'at').at(-1)?.acted).toBe(true)
		expect(last()?.acted).toBe(true)
	})

	it('opens a page as their doing once, not on a reconnect or by following', () => {
		const ats = () => sent.filter((one) => one.type === 'at')
		expect(ats()[0]?.acted).toBe(true)
		page = 'q'
		connection.navigated(false)
		expect(ats().at(-1)?.acted).toBe(false)
		socket.onclose?.()
		vi.advanceTimersByTime(1000)
		socket = sockets.at(-1) as Socket
		says({ type: 'hello', user: 'me' })
		expect(ats().at(-1)).toEqual({ type: 'at', page: 'q', acted: false })
	})

	const renewed = () => {
		const pong = () => socket.onmessage?.({ data: 'pong' })
		for (let t = 0; t < RENEW_AFTER; t += 25_000) {
			vi.advanceTimersByTime(25_000)
			if (sockets.length > 1) break
			pong()
		}
		return sockets.at(-1) as (typeof sockets)[number]
	}

	it('renews beside the old socket, without a sync or a gap', () => {
		here('a')
		vi.advanceTimersByTime(1000)
		sync.mockClear()
		const old = sockets[0] as (typeof sockets)[number]
		const next = renewed()
		expect(sockets).toHaveLength(2)
		expect(connection.connected()).toBe(true)
		next.onmessage?.({ data: '{"type":"hello","user":"me"}' })
		old.onclose?.({ code: 1000 })
		expect(connection.seen()).toHaveLength(1)
		expect(next.sent[0]).toEqual({ type: 'at', page: 'p', acted: false })
		expect(next.sent[1]).toMatchObject({ type: 'caret', acted: false })
		vi.advanceTimersByTime(1000)
		expect(sync).not.toHaveBeenCalled()
		old.onmessage?.({ data: '{"type":"changed"}' })
		vi.advanceTimersByTime(1000)
		expect(sync).toHaveBeenCalledTimes(1)
	})

	it('syncs after a renewal when the old socket did not end cleanly', () => {
		sync.mockClear()
		const old = sockets[0] as (typeof sockets)[number]
		const next = renewed()
		old.onclose?.({ code: 1006 })
		next.onmessage?.({ data: '{"type":"hello","user":"me"}' })
		vi.advanceTimersByTime(1000)
		expect(sync).toHaveBeenCalled()
	})

	it('keeps the old socket when a renewal fails', () => {
		here('a')
		const old = sockets[0] as (typeof sockets)[number]
		const next = renewed()
		next.onclose?.()
		expect(connection.connected()).toBe(true)
		expect(old.closed).toBe(false)
		old.onclose?.({ code: 4001 })
		expect(connection.connected()).toBe(false)
	})
})
