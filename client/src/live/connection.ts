import {
	RENEW_AFTER,
	TOO_MANY,
	type Change,
	type ClientMessage,
	type PersonAt,
	type ServerMessage,
	type Where,
} from '../../../src/app/live-types'
import { NOBODY, unexpired, type Presence } from './presence'

const PING_EVERY = 25_000
const AWAY_AFTER = 30_000
const MAX_WAIT = 30_000
const COALESCE = 150
export const CARET_EVERY = 100
// How long after their own input a scroll is still theirs
export const SCROLL_OF = 1000

export type Socket = {
	send(data: string): void
	close(): void
	onmessage: ((event: { data: unknown }) => void) | null
	onclose: ((event?: { code?: number }) => void) | null
}

export type Host = {
	/** Who to connect as, or nothing while there should be no connection */
	user(): string | undefined
	page(): string | null
	hidden(): boolean
	open(): Socket
	/** Whether the copy already has this version */
	has(change: Change): boolean
	sync(): void
	frame(draw: () => void): void
}

// A higher rank used the app more recently
export type Seen = PersonAt & { rank: number }

export function parse(data: unknown): ServerMessage | undefined {
	if (typeof data !== 'string') return
	let message: ServerMessage
	try {
		message = JSON.parse(data)
	} catch {
		return
	}
	const known =
		(message?.type === 'hello' && typeof message.user === 'string') ||
		(message?.type === 'people' && Array.isArray(message.people)) ||
		(message?.type === 'agents' && Array.isArray(message.agents)) ||
		message?.type === 'changed' ||
		(message?.type === 'caret' && typeof message.id === 'string')
	return known ? message : undefined
}

export const retryIn = (attempt: number, random = Math.random()) =>
	Math.min(MAX_WAIT, 1000 * 2 ** attempt) * (0.5 + random / 2)

export function createConnection(host: Host) {
	let state: Presence = NOBODY
	const listeners = new Set<() => void>()
	let socket: Socket | undefined
	let renewal: Socket | undefined
	let openedAt = 0
	let as: string | undefined
	let attempt = 0
	let open = false
	let heard = true
	let away = false
	let met = false
	let said: string | null = null
	let changes: Change[] = []
	let retry: ReturnType<typeof setTimeout> | undefined
	let pings: ReturnType<typeof setInterval> | undefined
	let leaving: ReturnType<typeof setTimeout> | undefined
	let expiry: ReturnType<typeof setTimeout> | undefined
	let syncing: ReturnType<typeof setTimeout> | undefined
	let places = new Map<string, Seen>()
	let ranks = 0
	let framed = false
	const watching = new Set<() => void>()
	let looking: { page: string; read(): Where | null } | undefined
	let told = ''
	let acting = false
	let inputAt = -Infinity
	let readAt = 0
	let later: ReturnType<typeof setTimeout> | undefined

	const placesChanged = () => {
		for (const listener of watching) listener()
	}

	// Placing costs, so a flood of carets is drawn once
	function placesSoon() {
		if (framed) return
		framed = true
		host.frame(() => {
			framed = false
			placesChanged()
		})
	}

	const others = (page: string) =>
		[...places.values()].filter((one) => one.page === page)

	// Only while somebody else is there to see it
	function tell() {
		if (!open || !said || looking?.page !== said || !others(said).length) {
			// Input nobody saw must not outrank another tab's when they arrive
			acting = false
			return
		}
		const wait = readAt + CARET_EVERY - Date.now()
		if (wait > 0) {
			later ??= setTimeout(() => {
				later = undefined
				tell()
			}, wait)
			return
		}
		const where = looking.read()
		if (!where) return
		readAt = Date.now()
		const text = JSON.stringify(where)
		if (text === told && !acting) return
		told = text
		send({ type: 'caret', ...where, acted: acting })
		acting = false
	}

	const send = (message: ClientMessage) => socket?.send(JSON.stringify(message))

	function seeing(people: PersonAt[]) {
		const here = said ? new Set(others(said).map((one) => one.id)) : undefined
		// The server lists the one in use last
		places = new Map(
			people.map((person, i) => [person.id, { ...person, rank: i + 1 }]),
		)
		ranks = people.length
		// A newcomer is told at once
		if (said && others(said).some((one) => !here?.has(one.id))) told = ''
	}

	function show(next: Presence) {
		state = next
		for (const listener of listeners) listener()
		clearTimeout(expiry)
		const first = Math.min(...state.agents.map((agent) => agent.until))
		if (Number.isFinite(first)) {
			expiry = setTimeout(
				() => show({ ...state, agents: unexpired(state.agents, Date.now()) }),
				first - Date.now() + 1,
			)
		}
	}

	function discard(old: Socket | undefined) {
		if (!old) return
		old.onmessage = old.onclose = null
		old.close()
	}

	function drop() {
		clearTimeout(retry)
		retry = undefined
		clearInterval(pings)
		discard(socket)
		discard(renewal)
		socket = renewal = undefined
		const was = open || places.size > 0
		open = false
		said = null
		told = ''
		acting = false
		clearTimeout(later)
		later = undefined
		places = new Map()
		if (was) placesChanged()
		if (state !== NOBODY) show(NOBODY)
	}

	function lost() {
		drop()
		retry = setTimeout(connect, retryIn(attempt++))
	}

	function at(page: string | null, acted: boolean) {
		said = page
		// The server forgets the caret with the page
		told = ''
		send({ type: 'at', page, acted })
	}

	const pageNow = () => (away ? null : host.page())

	function say(acted = false) {
		const page = pageNow()
		if (open && page !== said) at(page, acted)
	}

	function ping() {
		// Nothing since the last one: a dead connection may never say so
		if (!heard) return lost()
		heard = false
		if (open) socket?.send('ping')
		if (open && !renewal && Date.now() - openedAt >= RENEW_AFTER) renew()
	}

	function syncSoon(change: Change) {
		changes.push(change)
		syncing ??= setTimeout(() => {
			syncing = undefined
			const news = changes.some((one) => !host.has(one))
			changes = []
			if (news) host.sync()
		}, COALESCE)
	}

	function greeted(user: string) {
		if (user !== as) {
			// The sync finds out who is signed in
			lost()
			return host.sync()
		}
		attempt = 0
		open = true
		openedAt = Date.now()
		// A reconnect opens no page
		say(!met)
		met = true
		// Whatever changed while there was no connection
		syncSoon({})
	}

	function receive(data: unknown) {
		heard = true
		const message = parse(data)
		if (!message) return
		if (message.type === 'hello') return greeted(message.user)
		if (!open) return
		if (message.type === 'changed') return syncSoon(message)
		if (message.type === 'caret') {
			const known = places.get(message.id)
			// What is not listed yet comes with the list
			if (!known) return
			const { caret, top, acted } = message
			const rank = acted === false ? known.rank : ++ranks
			places.set(known.id, { ...known, caret, top, rank })
			placesSoon()
		} else if (message.type === 'people') {
			seeing(message.people)
			show({ ...state, people: message.people })
			placesChanged()
			tell()
		} else {
			const now = Date.now()
			const agents = message.agents.map(({ left, ...agent }) => ({
				...agent,
				until: now + left,
			}))
			show({ ...state, agents })
		}
	}

	function wire(next: Socket) {
		next.onmessage = (event) => receive(event.data)
		next.onclose = (event) => {
			// Reconnecting at once would only close another
			if (event?.code === TOO_MANY) attempt = Math.max(attempt, 5)
			lost()
		}
	}

	// A new socket beside the old one, which the server closes on accepting it,
	// so that the sign-in is checked again without others seeing a gap
	function renew() {
		const old = socket
		if (!old) return
		const next = (renewal = host.open())
		let ended = false
		old.onclose = (event) => {
			ended = true
			// Only a clean end is sure to have delivered all its news
			if (event?.code !== 1000) syncSoon({})
		}
		next.onclose = () => {
			renewal = undefined
			if (ended) return lost()
			wire(old)
		}
		next.onmessage = (event) => {
			const message = parse(event.data)
			if (message?.type !== 'hello') return
			if (message.user !== as) {
				lost()
				return host.sync()
			}
			old.onmessage = (last) => {
				const news = parse(last.data)
				if (news?.type === 'changed') syncSoon(news)
			}
			renewal = undefined
			socket = next
			wire(next)
			heard = true
			openedAt = Date.now()
			at(pageNow(), false)
			tell()
		}
	}

	function connect() {
		drop()
		as = host.user()
		if (as === undefined) return
		socket = host.open()
		wire(socket)
		heard = false
		pings = setInterval(ping, PING_EVERY)
	}

	return {
		subscribe(listener: () => void) {
			listeners.add(listener)
			return () => listeners.delete(listener)
		},
		get: () => state,
		connected: () => open,

		seen: () => [...places.values()],
		watchPlaces(listener: () => void) {
			watching.add(listener)
			return () => watching.delete(listener)
		},

		look(page: string, read: () => Where | null) {
			const mine = { page, read }
			looking = mine
			return () => {
				if (looking === mine) looking = undefined
			}
		},
		looked(acted = false) {
			acting ||= acted
			tell()
		},
		input() {
			inputAt = Date.now()
		},
		// A scroll without input is a merge's doing, or following's
		scrolled() {
			if (Date.now() - inputAt < SCROLL_OF) {
				inputAt = Date.now()
				acting = true
			}
			tell()
		},
		focused() {
			if (open && said) send({ type: 'at', page: said, acted: true })
			acting = true
			tell()
		},

		// Whether there should be a connection, or for whom, may have changed
		check() {
			const user = host.user()
			if (user !== as || (user !== undefined && !socket && !retry)) connect()
		},

		// On return: at once, without waiting out the backoff
		wake() {
			attempt = 0
			if (!socket) connect()
			else if (open) socket.send('ping')
		},

		navigated: say,

		visibility() {
			clearTimeout(leaving)
			if (host.hidden()) {
				leaving = setTimeout(() => {
					away = true
					say()
				}, AWAY_AFTER)
			} else {
				away = false
				say()
			}
		},

		stop() {
			as = undefined
			drop()
			clearTimeout(leaving)
			clearTimeout(syncing)
			syncing = undefined
			changes = []
		},
	}
}
