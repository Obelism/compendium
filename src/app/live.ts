// One per deployment
import { DurableObject } from 'cloudflare:workers'
import { z } from 'zod'
import { idOf } from '../service/schemas'
import { ID_LENGTH } from '../service/shared'
import {
	TOO_MANY,
	type AgentActivity,
	type Change,
	type PersonAt,
	type ServerMessage,
	type Tab,
	type Where,
} from './live-types'

export const AGENT_FOR = 2 * 60_000
export const EDITING_FOR = 30_000
export const MAX_MESSAGE = 1024
export const MAX_PER_USER = 20
export const MAX_SOCKETS = 200
const SWEEP_EVERY = 60_000
// Visible tabs ping well within this
const SILENT = 90_000
// So that a revoked sign-in does not keep listening
export const MAX_AGE = 10 * 60_000
// A pending timer keeps the object awake, so what it holds is not lost
const COALESCE = 100
export const CARET_BURST = 20
const CARET_REFILL = 50

const hash = z.int().min(0).max(0xffff_ffff)
const pos = z.strictObject({
	at: z.int().min(0).max(0x7fff_ffff),
	before: hash,
	after: hash,
})

const clientMessage = z.discriminatedUnion('type', [
	z.object({
		type: z.literal('at'),
		page: idOf(ID_LENGTH).nullable(),
		acted: z.boolean().optional(),
	}),
	z.strictObject({
		type: z.literal('caret'),
		caret: z.strictObject({ anchor: pos, head: pos }).nullable(),
		top: pos.nullable(),
		acted: z.boolean().optional(),
	}),
])

type Connection = Tab &
	Partial<Where> & {
		// What others know it by, as a tab id could be connected with
		id: string
		page: string | null
		since: number
		activeAt?: number
	}

type Move = Where & { acted: boolean }

type StoredAgent = AgentActivity & { until: number; edited?: number }

const connection = (ws: WebSocket) => ws.deserializeAttachment() as Connection

const agentsOf = (user = '') => (user ? `agent:${user}\n` : 'agent:')

function parseMessage(raw: string | ArrayBuffer) {
	if (typeof raw !== 'string' || raw.length > MAX_MESSAGE) return
	try {
		return clientMessage.safeParse(JSON.parse(raw)).data
	} catch {
		return
	}
}

function close(ws: WebSocket, code: number) {
	try {
		ws.close(code)
	} catch {
		// Closed already
	}
}

// Returns whether others saw it somewhere
function forget(ws: WebSocket, code: number) {
	const held = connection(ws)
	ws.serializeAttachment({ ...held, page: null })
	close(ws, code)
	return !!held.page
}

function send(ws: WebSocket, message: ServerMessage) {
	try {
		ws.send(JSON.stringify(message))
	} catch {
		// Gone, and its close will say so
	}
}

export class Live extends DurableObject<Env> {
	private pending?: ReturnType<typeof setTimeout>
	private flushing?: ReturnType<typeof setTimeout>
	private buckets = new WeakMap<WebSocket, { tokens: number; at: number }>()
	private late = new Map<WebSocket, Move>()

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env)
		ctx.setWebSocketAutoResponse(
			new WebSocketRequestResponsePair('ping', 'pong'),
		)
	}

	// Only the Worker reaches this, having checked who asks
	async fetch(request: Request): Promise<Response> {
		const user = decodeURIComponent(request.headers.get('X-Live-User') ?? '')
		const tab = request.headers.get('X-Live-Tab') ?? ''
		if (!user || !tab) return new Response(null, { status: 400 })
		// An app that will say where it is takes its old place over unseen
		const keep = new URL(request.url).searchParams.has('keep')
		const { seen, earlier } = this.makeRoom({ user, tab }, keep)
		if (seen) this.sendPeople()
		if (this.sockets().length >= MAX_SOCKETS) {
			return new Response(null, { status: 503 })
		}
		const [client, server] = Object.values(new WebSocketPair()) as [
			WebSocket,
			WebSocket,
		]
		this.ctx.acceptWebSocket(server)
		server.serializeAttachment({
			...(keep ? earlier : undefined),
			id: earlier?.id ?? crypto.randomUUID().replaceAll('-', ''),
			user,
			tab,
			page: (keep && earlier?.page) || null,
			since: Date.now(),
		} satisfies Connection)
		send(server, { type: 'hello', user })
		send(server, { type: 'people', people: this.peopleBut(server) })
		send(server, { type: 'agents', agents: this.agents() })
		return new Response(null, { status: 101, webSocket: client })
	}

	async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
		const message = parseMessage(raw)
		if (!message || ws.readyState !== WebSocket.OPEN) return
		const held = connection(ws)
		const acted = message.acted ?? true
		if (message.type === 'caret') {
			const { caret, top } = message
			if (held.page) this.limit(ws, { caret, top, acted })
			return
		}
		if (held.page === message.page) {
			if (acted && held.page) this.activate(ws, held)
			return
		}
		this.late.delete(ws)
		const { id, user, tab, since } = held
		ws.serializeAttachment({
			id,
			user,
			tab,
			since,
			page: message.page,
			activeAt: acted ? Date.now() : held.activeAt,
		} satisfies Connection)
		this.sendPeople()
		if (message.page) await this.sweepLater()
	}

	async webSocketClose(ws: WebSocket) {
		close(ws, 1000)
		if (connection(ws).page) this.sendPeople()
	}

	async webSocketError(ws: WebSocket) {
		await this.webSocketClose(ws)
	}

	// A device that vanishes closes nothing
	async alarm() {
		if (this.expire({ silent: true })) this.sendPeople()
		if (this.sockets().some((ws) => connection(ws).page)) {
			await this.sweepLater()
		}
	}

	async agent(activity: AgentActivity) {
		const { user, name, page } = activity
		const key = `${agentsOf(user)}${name}\n${page}`
		const now = Date.now()
		const edited =
			activity.mode === 'editing'
				? now
				: this.ctx.storage.kv.get<StoredAgent>(key)?.edited
		this.ctx.storage.kv.put(key, {
			...activity,
			mode: edited && now - edited < EDITING_FOR ? 'editing' : 'reading',
			edited,
			until: now + AGENT_FOR,
		} satisfies StoredAgent)
		this.evictAgents(user)
		const agents = this.agents()
		this.broadcast({ type: 'agents', agents })
	}

	async changed(change: Change, from?: Tab) {
		this.broadcast({ type: 'changed', ...change }, from)
	}

	// Their tab on another page is now the one to follow
	private activate(ws: WebSocket, held: Connection) {
		ws.serializeAttachment({ ...held, activeAt: Date.now() })
		const elsewhere = this.sockets().some((other) => {
			const { user, page } = connection(other)
			return user === held.user && page && page !== held.page
		})
		if (elsewhere) this.sendPeople()
	}

	private take(ws: WebSocket) {
		const now = Date.now()
		const bucket = this.buckets.get(ws) ?? { tokens: CARET_BURST, at: now }
		const tokens = Math.min(
			CARET_BURST,
			bucket.tokens + (now - bucket.at) / CARET_REFILL,
		)
		const taken = tokens >= 1
		this.buckets.set(ws, { tokens: tokens - (taken ? 1 : 0), at: now })
		return taken
	}

	// What is over the limit waits, and only the newest of it
	private limit(ws: WebSocket, move: Move) {
		move.acted ||= !!this.late.get(ws)?.acted
		if (this.take(ws)) {
			this.late.delete(ws)
			this.move(ws, move)
		} else {
			this.late.set(ws, move)
			this.flushLater()
		}
	}

	private flushLater() {
		this.flushing ??= setTimeout(() => {
			this.flushing = undefined
			for (const [ws, move] of this.late) {
				const open = ws.readyState === WebSocket.OPEN
				if (open && !this.take(ws)) continue
				this.late.delete(ws)
				if (open) this.move(ws, move)
			}
			if (this.late.size) this.flushLater()
		}, COALESCE)
	}

	private move(ws: WebSocket, { caret, top, acted }: Move) {
		const held = connection(ws)
		if (!held.page) return
		const activeAt = acted ? Date.now() : held.activeAt
		ws.serializeAttachment({ ...held, caret, top, activeAt })
		const { id, page } = held
		for (const other of this.sockets()) {
			if (other === ws || connection(other).page !== page) continue
			send(other, { type: 'caret', id, caret, top, acted })
		}
	}

	private sockets() {
		return this.ctx.getWebSockets().filter((ws) => {
			if (ws.readyState !== WebSocket.OPEN) return false
			return Date.now() - connection(ws).since < MAX_AGE
		})
	}

	// Closes what is too old, or silent. Returns whether others saw any of it
	private expire({ silent = false } = {}) {
		let seen = false
		for (const ws of this.ctx.getWebSockets()) {
			if (ws.readyState !== WebSocket.OPEN) continue
			const { page, since } = connection(ws)
			const heard = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime()
			const old = Date.now() - since >= MAX_AGE
			const mute =
				silent && page && Date.now() - Math.max(since, heard ?? 0) > SILENT
			if (old || mute) seen = forget(ws, old ? 4001 : 4000) || seen
		}
		return seen
	}

	// A tab's earlier sockets, and a user's oldest beyond the cap
	private makeRoom({ user, tab }: Tab, keep: boolean) {
		let seen = this.expire()
		let earlier: Connection | undefined
		const others: WebSocket[] = []
		for (const ws of this.sockets()) {
			const held = connection(ws)
			if (held.user !== user) continue
			if (held.tab === tab) {
				earlier = held
				const shown = forget(ws, 1000)
				seen ||= shown && !keep
			} else others.push(ws)
		}
		others.sort((a, b) => connection(a).since - connection(b).since)
		for (const ws of others.slice(0, -(MAX_PER_USER - 1))) {
			seen = forget(ws, TOO_MANY) || seen
		}
		return { seen, earlier }
	}

	private broadcast(message: ServerMessage, but?: Tab) {
		if (this.expire()) this.sendPeople()
		for (const ws of this.sockets()) {
			const { user, tab } = connection(ws)
			if (user !== but?.user || tab !== but.tab) send(ws, message)
		}
	}

	// Apps follow the last of a person's tabs, so the one in use comes last
	private here() {
		return this.sockets()
			.map((ws) => ({ ws, held: connection(ws) }))
			.sort((a, b) => (a.held.activeAt ?? 0) - (b.held.activeAt ?? 0))
			.flatMap(({ ws, held: { id, user, page, caret, top } }) =>
				page ? [{ ws, person: { id, user, page, caret, top } }] : [],
			)
	}

	private peopleBut(to: WebSocket, here = this.here()): PersonAt[] {
		return here.filter(({ ws }) => ws !== to).map(({ person }) => person)
	}

	// Once for a burst, as everyone is told about everyone
	private sendPeople() {
		this.pending ??= setTimeout(() => {
			this.pending = undefined
			this.expire()
			const here = this.here()
			for (const ws of this.sockets()) {
				send(ws, { type: 'people', people: this.peopleBut(ws, here) })
			}
		}, COALESCE)
	}

	private evictAgents(user: string) {
		const kv = this.ctx.storage.kv
		const held = [...kv.list<StoredAgent>({ prefix: agentsOf(user) })]
		held.sort(([, a], [, b]) => b.until - a.until)
		for (const [key] of held.slice(MAX_PER_USER)) kv.delete(key)
	}

	// The time left, as device clocks differ
	private agents() {
		const now = Date.now()
		const kv = this.ctx.storage.kv
		return [...kv.list<StoredAgent>({ prefix: agentsOf() })].flatMap(
			([key, { until, edited: _, ...agent }]) => {
				if (until > now) return [{ ...agent, left: until - now }]
				kv.delete(key)
				return []
			},
		)
	}

	private async sweepLater() {
		if ((await this.ctx.storage.getAlarm()) === null) {
			await this.ctx.storage.setAlarm(Date.now() + SWEEP_EVERY)
		}
	}
}
