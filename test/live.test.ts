import { runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test'
import { env, exports } from 'cloudflare:workers'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { agentName } from '../src/app/agent'
import {
	CARET_BURST,
	MAX_AGE,
	MAX_PER_USER,
	MAX_SOCKETS,
} from '../src/app/live'
import type { ServerMessage } from '../src/app/live-types'
import app from '../src/index'
import { newProject } from './helpers'
import { ok, tool } from './mcp-client'

vi.spyOn(console, 'error').mockImplementation(() => {})

const USER = 'dev@example.com'
const ORIGIN = 'http://localhost'

const opened: WebSocket[] = []

afterEach(() => {
	for (const ws of opened.splice(0)) ws.close(1000)
})

const newTab = () => crypto.randomUUID().replaceAll('-', '')

// Document ids by their shape
const ONE = 'pageone00000'
const TWO = 'pagetwo00000'

function upgrade(
	headers: Record<string, string> = { Origin: ORIGIN },
	tab = newTab(),
	query = '',
) {
	return exports.default.fetch(`${ORIGIN}/api/live?tab=${tab}${query}`, {
		headers: { Host: 'localhost', Upgrade: 'websocket', ...headers },
	})
}

// Signed in as another user than the exported Worker's
const upgradeAs = (user: string, tab: string, query = '') =>
	app.request(
		`${ORIGIN}/api/live?tab=${tab}${query}`,
		{ headers: { Host: 'localhost', Upgrade: 'websocket', Origin: ORIGIN } },
		{ ...env, DEV_USER_EMAIL: user },
	)

async function connect({ user = USER, tab = newTab(), keep = false } = {}) {
	const query = keep ? '&keep=1' : ''
	const response = await (user === USER
		? upgrade(undefined, tab, query)
		: upgradeAs(user, tab, query))
	expect(response.status).toBe(101)
	const ws = response.webSocket as WebSocket
	const heard: (ServerMessage | 'pong')[] = []
	const closed: number[] = []
	ws.addEventListener('message', ({ data }) => {
		heard.push(data === 'pong' ? 'pong' : JSON.parse(data as string))
	})
	ws.addEventListener('close', ({ code }) => {
		closed.push(code)
	})
	ws.accept()
	opened.push(ws)
	const last = <T extends ServerMessage['type']>(type: T) =>
		heard.findLast((one) => one !== 'pong' && one.type === type) as
			Extract<ServerMessage, { type: T }> | undefined
	return {
		ws,
		tab,
		heard,
		closed,
		last,
		at: (page: string | null) => ws.send(JSON.stringify({ type: 'at', page })),
		people: () => last('people')?.people.map(({ user, page }) => [user, page]),
		agents: () => last('agents')?.agents ?? [],
		changes: () =>
			heard.filter((one) => one !== 'pong' && one.type === 'changed'),
	}
}

const until = (check: () => void) => vi.waitFor(check, { timeout: 3000 })

// Messages on one socket are handled in order, so a pong ends the queue
async function settled(client: Awaited<ReturnType<typeof connect>>) {
	const before = client.heard.filter((one) => one === 'pong').length
	client.ws.send('ping')
	await until(() =>
		expect(client.heard.filter((one) => one === 'pong').length).toBeGreaterThan(
			before,
		),
	)
}

// As if connected that long ago
const age = (tab: string, ms: number) =>
	runInDurableObject(env.LIVE.getByName('live'), (_, state) => {
		for (const ws of state.getWebSockets()) {
			const held = ws.deserializeAttachment()
			if (held.tab === tab) {
				ws.serializeAttachment({ ...held, since: Date.now() - ms })
			}
		}
	})

const write = (
	path: string,
	body?: unknown,
	method = 'POST',
	headers: Record<string, string> = {},
) =>
	exports.default.fetch(`${ORIGIN}/api${path}`, {
		method,
		headers: {
			Host: 'localhost',
			Origin: ORIGIN,
			'Content-Type': 'application/json',
			...headers,
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	})

async function newDocument() {
	const project = await newProject()
	const res = await write('/documents', {
		project,
		title: 'Page',
		body: 'Text',
	})
	expect(res.status).toBe(201)
	return (await res.json()) as { id: string; version: number }
}

describe('connecting', () => {
	it('refuses a foreign or missing Origin', async () => {
		for (const headers of [{ Origin: 'https://evil.example' }, {}]) {
			const res = await upgrade(headers as Record<string, string>)
			expect(res.status).toBe(403)
			expect(await res.json()).toMatchObject({ error: 'bad_origin' })
		}
	})

	it('refuses a malformed tab id, or none', async () => {
		for (const tab of ['', 'abc', 'G'.repeat(32)]) {
			const res = await upgrade({ Origin: ORIGIN }, tab)
			expect(res.status).toBe(400)
		}
	})

	it('first says who is signed in', async () => {
		const one = await connect({ user: 'two@example.com' })
		await until(() => expect(one.heard.length).toBeGreaterThan(0))
		expect(one.heard[0]).toEqual({ type: 'hello', user: 'two@example.com' })
	})

	it('refuses the unauthenticated', async () => {
		const res = await app.request(
			`https://kb.example.com/api/live?tab=${newTab()}`,
			{
				headers: { Upgrade: 'websocket', Origin: 'https://kb.example.com' },
			},
			{ ...env, DEV_USER_EMAIL: '' },
		)
		expect(res.status).toBe(403)
		expect(await res.json()).toMatchObject({ error: 'unauthenticated' })
	})

	it('wants an upgrade', async () => {
		const res = await exports.default.fetch(`${ORIGIN}/api/live`, {
			headers: { Host: 'localhost' },
		})
		expect(res.status).toBe(426)
	})

	it('keeps the security headers on the upgrade', async () => {
		const res = await upgrade()
		expect(res.headers.get('Content-Security-Policy')).toContain("'self'")
		res.webSocket?.accept()
		res.webSocket?.close(1000)
	})

	it('takes identity from the server only', async () => {
		const res = await upgrade({
			Origin: ORIGIN,
			'X-Live-User': 'someone@example.com',
		})
		const ws = res.webSocket as WebSocket
		ws.accept()
		opened.push(ws)
		const watcher = await connect()
		ws.send(
			JSON.stringify({
				type: 'at',
				page: ONE,
				user: 'someone@example.com',
			}),
		)
		await until(() => expect(watcher.people()).toEqual([[USER, ONE]]))
	})
})

describe('people', () => {
	it('see each other, and not themselves', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		await until(() => expect(two.people()).toEqual([[USER, ONE]]))
		two.at(TWO)
		await until(() => expect(one.people()).toEqual([[USER, TWO]]))
		expect(two.people()).toEqual([[USER, ONE]])

		const late = await connect()
		await until(() => expect(late.people()).toHaveLength(2))
	})

	it('are told apart by who signed in', async () => {
		const one = await connect()
		const two = await connect({ user: 'two@example.com' })
		one.at(ONE)
		two.at(ONE)
		await until(() => {
			expect(two.people()).toEqual([[USER, ONE]])
			expect(one.people()).toEqual([['two@example.com', ONE]])
		})
	})

	it('leave the page, and the app', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		one.at(null)
		await until(() => expect(two.people()).toEqual([]))
		one.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		one.ws.close(1000)
		await until(() => expect(two.people()).toEqual([]))
	})

	it('ignore what they cannot read', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		const before = two.heard.length
		one.ws.send('not json')
		one.ws.send('null')
		one.ws.send(JSON.stringify({ type: 'caret', page: 'x' }))
		one.ws.send(JSON.stringify({ type: 'at', page: 5 }))
		one.ws.send(JSON.stringify({ type: 'at' }))
		for (const page of ['short', 'PAGEONE00000', `${TWO}0`, '../../secret']) {
			one.at(page)
		}
		one.ws.send(new Uint8Array([1, 2, 3]))
		one.ws.send(
			JSON.stringify({ type: 'at', page: TWO, pad: 'x'.repeat(2000) }),
		)
		await settled(one)
		await settled(two)
		expect(two.heard.slice(before)).toEqual(['pong'])
	})

	const pos = (at: number) => ({ at, before: 1, after: 2 })
	const where = (at: number) => ({
		caret: { anchor: pos(at), head: pos(at) },
		top: pos(0),
	})
	const caret = (
		client: Awaited<ReturnType<typeof connect>>,
		message: object,
	) => client.ws.send(JSON.stringify({ type: 'caret', ...message }))
	const carets = (client: Awaited<ReturnType<typeof connect>>) =>
		client.heard.filter((one) => one !== 'pong' && one.type === 'caret')

	it('relay a caret to the same page only, and not back', async () => {
		const one = await connect()
		const two = await connect()
		const elsewhere = await connect()
		one.at(ONE)
		two.at(ONE)
		elsewhere.at(TWO)
		await until(() => expect(two.people()).toHaveLength(2))
		caret(one, where(5))
		await until(() =>
			expect(carets(two)).toEqual([
				{
					type: 'caret',
					id: expect.any(String),
					acted: true,
					...where(5),
				},
			]),
		)
		await settled(one)
		await settled(elsewhere)
		expect(carets(one)).toEqual([])
		expect(carets(elsewhere)).toEqual([])
	})

	it('give a newcomer the latest caret, until the page changes', async () => {
		const one = await connect()
		one.at(ONE)
		caret(one, where(3))
		caret(one, where(4))
		await settled(one)
		const late = await connect()
		const held = () => late.last('people')?.people[0]
		await until(() => expect(held()).toMatchObject(where(4)))
		one.at(TWO)
		await until(() => expect(held()?.page).toBe(TWO))
		expect(held()?.caret).toBeUndefined()
		expect(held()?.top).toBeUndefined()
	})

	it('ignore a caret they cannot read, or from nowhere', async () => {
		const one = await connect()
		const two = await connect()
		two.at(ONE)
		caret(one, where(1))
		await settled(one)
		one.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		for (const message of [
			{},
			{ caret: null },
			where(-1),
			where(1.5),
			where(2 ** 40),
			{ ...where(1), text: 'secret' },
			{ caret: null, top: { at: 1, before: 'a', after: 2 } },
			{ caret: null, top: { at: 1, before: 2 ** 32, after: 2 } },
		]) {
			caret(one, message)
		}
		await settled(one)
		await settled(two)
		expect(carets(two)).toEqual([])
		caret(one, { caret: null, top: null })
		await until(() => expect(carets(two)).toHaveLength(1))
	})

	const idOn = (client: Awaited<ReturnType<typeof connect>>, page: string) =>
		client.last('people')?.people.find((person) => person.page === page)?.id

	it('are known by an id of the server, never by their tab', async () => {
		const watcher = await connect()
		watcher.at(ONE)
		const one = await connect()
		const other = await connect({ user: 'two@example.com' })
		one.at(ONE)
		other.at(ONE)
		await until(() => expect(watcher.people()).toHaveLength(2))
		caret(one, where(2))
		await until(() => expect(carets(watcher)).toHaveLength(1))
		const everything = JSON.stringify([watcher.heard, one.heard, other.heard])
		for (const { tab } of [watcher, one, other]) {
			expect(everything).not.toContain(tab)
		}
		const ids = watcher.last('people')?.people.map((person) => person.id)
		expect(new Set(ids).size).toBe(2)
		expect(carets(watcher)[0]).toMatchObject({
			id: expect.stringMatching(/^[0-9a-f]{32}$/),
		})
	})

	it('take their own place over without others seeing it', async () => {
		const watcher = await connect()
		watcher.at(ONE)
		const old = await connect({ keep: true })
		old.at(ONE)
		caret(old, where(7))
		await until(() => expect(carets(watcher)).toHaveLength(1))
		await until(() => expect(watcher.people()).toHaveLength(1))
		const id = idOn(watcher, ONE)
		const before = watcher.heard.length
		const next = await connect({ tab: old.tab, keep: true })
		await until(() => expect(old.closed).toEqual([1000]))
		next.at(ONE)
		await settled(next)
		// Longer than people are held back for
		await new Promise((resolve) => setTimeout(resolve, 300))
		await settled(watcher)
		expect(watcher.heard.slice(before)).toEqual(['pong'])
		const late = await connect()
		await until(() =>
			expect(late.last('people')?.people).toContainEqual({
				id,
				user: USER,
				page: ONE,
				...where(7),
			}),
		)
	})

	it('keep their id, but not their place, for an app that cannot say', async () => {
		const watcher = await connect()
		const old = await connect()
		old.at(ONE)
		await until(() => expect(watcher.people()).toHaveLength(1))
		const id = idOn(watcher, ONE)
		const next = await connect({ tab: old.tab })
		await until(() => expect(watcher.people()).toEqual([]))
		next.at(ONE)
		await until(() => expect(idOn(watcher, ONE)).toBe(id))
	})

	it('list the tab in use last', async () => {
		const watcher = await connect()
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		await new Promise((resolve) => setTimeout(resolve, 5))
		two.at(TWO)
		const order = () => watcher.people()?.map(([, page]) => page)
		await until(() => expect(order()).toEqual([ONE, TWO]))
		const third = await connect()
		third.at(ONE)
		await until(() => expect(order()).toHaveLength(3))
		// Drift is not their doing
		caret(one, { ...where(1), acted: false })
		await settled(one)
		third.at(null)
		await until(() => expect(order()).toEqual([ONE, TWO]))
		await new Promise((resolve) => setTimeout(resolve, 5))
		// Focus, on the page it is on already
		one.ws.send(JSON.stringify({ type: 'at', page: ONE, acted: true }))
		await until(() => expect(order()).toEqual([TWO, ONE]))
	})

	it('relay whether a caret was their doing, and assume so', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		two.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		caret(one, { ...where(1), acted: false })
		caret(one, where(2))
		await until(() =>
			expect(carets(two)).toMatchObject([{ acted: false }, { acted: true }]),
		)
	})

	it('hold back a flood of carets, and still deliver the last', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		two.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		const many = CARET_BURST * 5
		for (let n = 1; n <= many; n++) caret(one, where(n))
		await until(() => expect(carets(two).at(-1)).toMatchObject(where(many)))
		expect(carets(two).length).toBeLessThan(many / 2)
	})

	it('keep one place per tab, however often it reconnects', async () => {
		const watcher = await connect()
		const lost = await connect()
		lost.at(ONE)
		await until(() => expect(watcher.people()).toHaveLength(1))
		const back = await connect({ tab: lost.tab })
		back.at(ONE)
		await until(() => {
			expect(lost.closed).toEqual([1000])
			expect(watcher.last('people')?.people).toEqual([
				{ id: expect.any(String), user: USER, page: ONE },
			])
			expect(back.people()).toEqual([])
		})
	})

	it('forgets a tab that reconnects without a page', async () => {
		const watcher = await connect()
		const lost = await connect()
		lost.at(ONE)
		await until(() => expect(watcher.people()).toHaveLength(1))
		await connect({ tab: lost.tab })
		await until(() => expect(watcher.people()).toEqual([]))
	})

	it("leave another user's tab of the same id alone", async () => {
		const mine = await connect()
		mine.at(ONE)
		const theirs = await connect({ user: 'two@example.com', tab: mine.tab })
		await until(() => expect(theirs.people()).toEqual([[USER, ONE]]))
		await settled(mine)
		expect(mine.closed).toEqual([])
	})

	it('are capped per user, closing the oldest', async () => {
		const other = await connect({ user: 'two@example.com' })
		const first = await connect()
		for (let n = 1; n < MAX_PER_USER; n++) await connect()
		expect(first.closed).toEqual([])
		await connect()
		await until(() => expect(first.closed).toEqual([4002]))
		expect(other.closed).toEqual([])
	})

	it('are capped in total', async () => {
		for (let n = 0; n < MAX_SOCKETS; n++) {
			await connect({ user: `user${n}@example.com` })
		}
		const res = await upgrade()
		expect(res.status).toBe(503)
	})

	it('are announced as gone when their sign-in ages out', async () => {
		const old = await connect()
		const watcher = await connect()
		old.at(ONE)
		await until(() => expect(watcher.people()).toHaveLength(1))
		await age(old.tab, MAX_AGE + 60_000)
		await write('/projects', { name: 'Aged', slug: 'aged-out' })
		await until(() => {
			expect(old.closed).toEqual([4001])
			expect(watcher.people()).toEqual([])
		})
	})

	it('are dropped when a device goes silent', async () => {
		const one = await connect()
		const two = await connect()
		one.at(ONE)
		await until(() => expect(two.people()).toHaveLength(1))
		const live = env.LIVE.getByName('live')
		await age(one.tab, 5 * 60_000)
		expect(await runDurableObjectAlarm(live)).toBe(true)
		await until(() => expect(two.people()).toEqual([]))
	})
})

describe('agents and changes', () => {
	it('show an MCP agent reading, then editing', async () => {
		const doc = await newDocument()
		const watcher = await connect()
		await ok('get_document', { id: doc.id })
		await until(() =>
			expect(watcher.agents()).toContainEqual(
				expect.objectContaining({
					user: USER,
					name: 'Agent',
					page: doc.id,
					mode: 'reading',
				}),
			),
		)
		expect(watcher.changes()).toEqual([])
		expect(watcher.agents()[0]?.left).toBeGreaterThan(60_000)

		await ok('update_document', {
			id: doc.id,
			base_version: doc.version,
			title: 'Renamed',
		})
		await until(() => {
			expect(watcher.changes()).toContainEqual({
				type: 'changed',
				id: doc.id,
				version: doc.version + 1,
			})
			const here = watcher.agents().filter((one) => one.page === doc.id)
			expect(here).toMatchObject([{ name: 'Agent', mode: 'editing' }])
		})
		const late = await connect()
		await until(() =>
			expect(late.agents().map((one) => one.page)).toContain(doc.id),
		)
	})

	it('shows an agent on the page it made', async () => {
		const project = await newProject()
		const watcher = await connect()
		const made = await ok('create_document', {
			project,
			title: 'Made',
			body: '',
		})
		await until(() => {
			expect(watcher.agents()).toContainEqual(
				expect.objectContaining({ page: made.id, mode: 'editing' }),
			)
		})
	})

	it('shows an agent on each page it works on', async () => {
		const [first, second] = [await newDocument(), await newDocument()]
		const watcher = await connect()
		await ok('get_document', { id: first.id })
		await ok('get_document', { id: second.id })
		await until(() => {
			const pages = watcher.agents().map((one) => one.page)
			expect(pages).toEqual(expect.arrayContaining([first.id, second.id]))
		})
	})

	it('keeps an agent editing while it reads back', async () => {
		const doc = await newDocument()
		const watcher = await connect()
		const live = env.LIVE.getByName('live')
		const activity = { user: USER, name: 'Reader', page: doc.id }
		const mode = () =>
			watcher.agents().find((one) => one.name === 'Reader')?.mode
		await live.agent({ ...activity, mode: 'editing' })
		await live.agent({ ...activity, mode: 'reading' })
		await settled(watcher)
		expect(mode()).toBe('editing')
		await runInDurableObject(live, (_, state) => {
			const key = `agent:${USER}\nReader\n${doc.id}`
			const held = state.storage.kv.get<object>(key)
			state.storage.kv.put(key, { ...held, edited: Date.now() - 31_000 })
		})
		await live.agent({ ...activity, mode: 'reading' })
		await until(() => expect(mode()).toBe('reading'))
	})

	it("keeps a user's latest agent places only", async () => {
		const watcher = await connect()
		const live = env.LIVE.getByName('live')
		for (let n = 0; n <= MAX_PER_USER; n++) {
			await live.agent({
				user: 'busy@example.com',
				name: 'Busy',
				page: `page${String(n).padStart(8, '0')}`,
				mode: 'reading',
			})
			await new Promise((resolve) => setTimeout(resolve, 2))
		}
		await settled(watcher)
		const pages = watcher
			.agents()
			.filter((one) => one.name === 'Busy')
			.map((one) => one.page)
		expect(pages).toHaveLength(MAX_PER_USER)
		expect(pages).not.toContain('page00000000')
	})

	it('does not send a tab its own writes', async () => {
		const doc = await newDocument()
		const writer = await connect()
		const other = await connect()
		const theirs = await connect({ user: 'two@example.com', tab: writer.tab })
		const saved = await write(
			`/documents/${doc.id}`,
			{ base_version: doc.version, title: 'Mine' },
			'PATCH',
			{ 'X-Tab': writer.tab },
		)
		expect(saved.status).toBe(200)
		await until(() => {
			expect(other.changes()).toHaveLength(1)
			expect(theirs.changes()).toHaveLength(1)
		})
		await settled(writer)
		expect(writer.changes()).toEqual([])
	})

	it('says nothing about failed calls', async () => {
		const doc = await newDocument()
		const watcher = await connect()
		await settled(watcher)
		const before = watcher.agents()
		const stale = await tool('update_document', {
			id: doc.id,
			base_version: 99,
			title: 'No',
		})
		expect(stale.isError).toBe(true)
		const refused = await write(
			`/documents/${doc.id}`,
			{ base_version: 99, title: 'No' },
			'PATCH',
		)
		expect(refused.status).toBe(409)
		await write('/sync/documents', { ids: [doc.id] })
		await new Promise((resolve) => setTimeout(resolve, 200))
		await settled(watcher)
		expect(watcher.changes()).toEqual([])
		expect(watcher.agents().map((one) => one.page)).toEqual(
			before.map((one) => one.page),
		)
	})

	it('sends changes made over HTTP', async () => {
		const doc = await newDocument()
		const watcher = await connect()
		const saved = await write(
			`/documents/${doc.id}`,
			{ base_version: doc.version, title: 'Saved' },
			'PATCH',
		)
		expect(saved.status).toBe(200)
		await until(() =>
			expect(watcher.changes()).toContainEqual({
				type: 'changed',
				id: doc.id,
				version: doc.version + 1,
			}),
		)
		await write('/projects', { name: 'Other', slug: 'other-live' })
		await until(() =>
			expect(watcher.changes()).toContainEqual({ type: 'changed' }),
		)
	})

	it('answers without the binding', async () => {
		const res = await app.request(
			'http://localhost/api/projects',
			{
				method: 'POST',
				headers: { Host: 'localhost', Origin: ORIGIN },
				body: JSON.stringify({ name: 'Unbound', slug: 'unbound' }),
			},
			{ ...env, LIVE: undefined },
		)
		expect(res.status).toBe(201)
	})
})

describe('agent names', () => {
	it('reads them from the client or its User-Agent', () => {
		expect(agentName('claude-code', 'node')).toBe('Claude Code')
		expect(agentName(undefined, 'claude-cli/2.0 (external)')).toBe(
			'Claude Code',
		)
		expect(agentName(undefined, 'opencode/1.0')).toBe('OpenCode')
		expect(agentName('codex-mcp-client', undefined)).toBe('Codex')
		expect(agentName(undefined, 'Cursor/3')).toBe('Cursor')
		expect(agentName(undefined, 'curl/8')).toBe('Agent')
		expect(agentName(undefined, undefined)).toBe('Agent')
		expect(agentName(`  My\n\u202eTool ${'x'.repeat(99)}`, '')).toBe(
			`MyTool ${'x'.repeat(33)}`,
		)
	})
})
