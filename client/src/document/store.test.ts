import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError, type Doc } from '../api'
import type { Patch } from './fields'
import {
	leftBehind,
	Store,
	type Backend,
	type Save,
	type Session,
	type Held,
	type State,
} from './store'

const doc: Doc = {
	id: 'a',
	title: 'Title',
	version: 1,
	project: 'p',
	folder: null,
	folderId: null,
	collection: null,
	tags: [],
	updated_by: 'me',
	updated_at: '2027-01-01T00:00:00Z',
	archived_at: null,
	body: 'one\ntwo\nthree\nfour',
}

function server() {
	const state = {
		doc,
		requests: [] as Record<string, unknown>[],
		// Applied to the next PATCHes
		failures: [] as ('offline' | 'lost' | 'invalid')[],
		slow: 0,
		// Pages made, and what happens to the next creates and moves
		made: [] as Doc[],
		creates: [] as ('offline' | 'lost' | 'invalid' | 'gone')[],
		moves: [] as Record<string, unknown>[],
		// The tab is gone: what was sent still arrives, nothing else happens
		closed: false,
		reading: 0,
		moveLost: 0,
		// Reads that find the network gone
		offline: 0,
		// The token of the write that made the newest version
		token: '',
		// Validation the real server would do
		refuses: (() => undefined) as (patch: Patch) => string | undefined,
		changes: vi.fn(),
		revisions: new Map<number, Doc>(),
	}
	const write = (patch: Partial<Doc>) => {
		state.token = ''
		state.doc = { ...state.doc, ...patch, version: state.doc.version + 1 }
		state.revisions.set(state.doc.version, state.doc)
		return state.doc
	}
	const backend: Backend = {
		create: async ({ id, write_id, ...sent }) => {
			state.requests.push({ create: sent })
			if (state.slow) await new Promise((r) => setTimeout(r, state.slow))
			const failure = state.creates.shift()
			if (failure === 'offline') throw new TypeError('Failed to fetch')
			const earlier = state.made.find((d) => d.id === id)
			if (earlier) return state.doc
			if (failure === 'gone') {
				throw new ApiError(404, 'not_found', 'Folder not found')
			}
			if (failure === 'invalid') {
				throw new ApiError(400, 'invalid_input', 'tags: too long')
			}
			const made: Doc = {
				...doc,
				id,
				version: 1,
				project: sent.project,
				folderId: sent.folder || null,
				title: sent.title,
				body: sent.body,
				tags: sent.tags,
				properties: sent.properties as Doc['properties'],
			}
			state.made.push(made)
			state.doc = made
			state.token = write_id
			state.revisions.set(1, made)
			if (failure === 'lost') throw new TypeError('Failed to fetch')
			return made
		},
		move: async (_, { base_version, project, folder }) => {
			state.moves.push({ base_version, project, folder })
			if (base_version !== state.doc.version) {
				throw new ApiError(409, 'conflict', 'Stale')
			}
			const moved = write({ project, folderId: folder || null })
			if (state.moveLost-- > 0) throw new TypeError('Failed to fetch')
			return moved
		},
		get: async (id) => {
			if (state.reading) await new Promise((r) => setTimeout(r, state.reading))
			if (state.offline-- > 0) throw new TypeError('Failed to fetch')
			if (id !== state.doc.id) throw new ApiError(404, 'not_found', 'No page')
			return state.doc
		},
		source: async () => 'mcp',
		revision: async (_, version) => {
			const found = state.revisions.get(version)
			if (!found) throw new ApiError(404, 'not_found', 'No such revision')
			return found
		},
		patch: async (id, { base_version, write_id, ...rest }: Save) => {
			const { after_write_id: after, ...patch } = rest
			state.requests.push({ base_version, ...patch, ...(after && { after }) })
			if (state.slow) await new Promise((r) => setTimeout(r, state.slow))
			const failure = state.failures.shift()
			if (failure === 'offline') throw new TypeError('Failed to fetch')
			const refusal = failure === 'invalid' ? 'Bad value' : state.refuses(patch)
			if (refusal) throw new ApiError(400, 'invalid_input', refusal)
			if (id !== state.doc.id) {
				throw new ApiError(404, 'not_found', 'No page')
			}
			if (
				base_version !== state.doc.version ||
				(after && after !== state.token)
			) {
				throw new ApiError(409, 'conflict', 'Stale')
			}
			const saved = write({
				...(patch as Partial<Doc>),
				...(patch.properties && {
					properties: {
						...state.doc.properties,
						...(patch.properties as Doc['properties']),
					},
				}),
				...(patch.title && { title: patch.title.trim() }),
			})
			state.token = write_id
			if (failure === 'lost') throw new TypeError('Failed to fetch')
			return saved
		},
	}
	const never = () => new Promise<never>(() => {})
	for (const name of ['create', 'patch', 'get'] as const) {
		const send = backend[name] as (...args: unknown[]) => Promise<Doc>
		Object.assign(backend, {
			[name]: async (...args: unknown[]) => {
				if (state.closed) return never()
				const answer = send(...args)
				await answer.catch(() => {})
				return state.closed ? never() : answer
			},
		})
	}
	const store = new Store(backend, state.changes)
	const session = store.open(doc)
	const detach = session.attach()
	return { state, store, session, detach, write }
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('saving', () => {
	it('waits for a pause and sends only what changed', async () => {
		const { state, session } = server()
		session.edit({ body: 'a' })
		await wait(600)
		session.edit({ body: 'ab' })
		await wait(999)
		expect(state.requests).toEqual([])
		expect(session.state.pending).toBe(true)
		await wait(1)
		expect(state.requests).toEqual([{ base_version: 1, body: 'ab' }])
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
		expect(session.state.doc.version).toBe(2)
	})

	it('saves at least every ten seconds while typing', async () => {
		const { state, session } = server()
		for (let i = 1; i <= 25; i++) {
			session.edit({ body: 'x'.repeat(i) })
			await wait(500)
		}
		expect(state.requests).toHaveLength(1)
		expect(state.requests[0]).toMatchObject({ body: 'x'.repeat(20) })
	})

	it('sends one request at a time and then what was typed meanwhile', async () => {
		const { state, session } = server()
		state.slow = 5000
		session.edit({ body: 'a' })
		await wait(1000)
		session.edit({ body: 'ab' })
		await wait(3000)
		expect(state.requests).toHaveLength(1)
		expect(session.state.phase).toBe('saving')
		await wait(2000 + 1000)
		expect(state.requests[1]).toEqual({ base_version: 2, body: 'ab' })
		await wait(5000)
		expect(session.state.pending).toBe(false)
	})

	it('flushes at once, including what follows a running request', async () => {
		const { state, session } = server()
		state.slow = 100
		session.edit({ body: 'a' })
		const first = session.flush()
		expect(state.requests).toHaveLength(1)
		session.edit({ body: 'ab' })
		await wait(200)
		expect(await first).toBe(true)
		expect(state.doc.body).toBe('ab')
	})

	it('retries with backoff', async () => {
		const { state, session } = server()
		state.failures = ['offline', 'offline', 'offline']
		session.edit({ body: 'a' })
		await wait(1000)
		expect(session.state.phase).toBe('retrying')
		await wait(2000)
		expect(state.requests).toHaveLength(2)
		await wait(3999)
		expect(state.requests).toHaveLength(2)
		await wait(1)
		expect(state.requests).toHaveLength(3)
		session.edit({ body: 'ab' })
		session.retryNow()
		await wait(0)
		expect(state.doc.body).toBe('ab')
		expect(session.state.phase).toBe('idle')
	})

	it('recognises its own save when the answer got lost', async () => {
		const { state, session } = server()
		state.failures = ['lost']
		session.edit({ body: 'one more' })
		await wait(1000)
		session.edit({ body: 'one more thing' })
		await wait(2000)
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
		expect(state.doc.body).toBe('one more thing')
	})

	it('shows a validation error and waits for the next change', async () => {
		const { state, session } = server()
		state.failures = ['invalid']
		session.edit({ body: 'a' })
		await wait(60_000)
		expect(state.requests).toHaveLength(1)
		expect(session.state).toMatchObject({
			phase: 'failed',
			error: 'Bad value',
		})
		session.edit({ body: 'ab' })
		await wait(1000)
		expect(state.doc.body).toBe('ab')
	})

	it('does not save an empty title, and restores the old one', async () => {
		const { state, session } = server()
		session.edit({ title: '' })
		await wait(2000)
		expect(state.requests).toEqual([])
		session.edit({ body: 'a' })
		await wait(1000)
		expect(state.requests).toEqual([{ base_version: 1, body: 'a' }])
		expect(session.state.draft.title).toBe('')
		session.revertTitle()
		expect(session.state.draft.title).toBe('Title')
		expect(session.state.pending).toBe(false)
	})

	it('leaves typed text alone when the server trims it', async () => {
		const { state, session } = server()
		session.edit({ title: 'New ' })
		await wait(1000)
		expect(state.doc.title).toBe('New')
		expect(session.state.draft.title).toBe('New ')
		expect(session.state.pending).toBe(false)
	})

	it('tells other views about metadata, and about text on leaving', async () => {
		const { state, session, detach } = server()
		session.edit({ body: 'a' })
		await wait(1000)
		expect(state.changes).not.toHaveBeenCalled()
		detach()
		await wait(0)
		expect(state.changes).toHaveBeenCalledTimes(1)
		session.attach()
		session.edit({ tags: ['x'] })
		await wait(1000)
		expect(state.changes).toHaveBeenCalledTimes(2)
	})
})

describe('leaving the page', () => {
	it('saves at once and forgets the session', async () => {
		const { state, store, session, detach } = server()
		session.edit({ body: 'a' })
		detach()
		await wait(0)
		expect(state.doc.body).toBe('a')
		expect(store.get('a')).toBeUndefined()
	})

	it('stays attached through an immediate remount', async () => {
		const { state, session, detach } = server()
		session.edit({ body: 'a' })
		detach()
		session.attach()
		await wait(0)
		expect(state.requests).toEqual([])
		expect(session.detached).toBe(false)
	})

	it('keeps retrying, and the text, after the page is gone', async () => {
		const { state, store, session, detach } = server()
		state.failures = ['offline']
		session.edit({ body: 'a' })
		detach()
		await wait(0)
		expect(store.get('a')?.state.draft.body).toBe('a')
		expect(store.unsaved()).toBe(true)
		await wait(2000)
		expect(state.doc.body).toBe('a')
		expect(store.get('a')).toBeUndefined()
	})
})

describe('a newer version on the server', () => {
	const typed = 'ONE\ntwo\nthree\nfour'

	it('merges separate changes and saves again', async () => {
		const { state, session, write } = server()
		write({ body: 'one\ntwo\nthree\nFOUR', tags: ['agent'] })
		session.edit({ body: typed })
		await wait(1000)
		expect(state.doc).toMatchObject({
			version: 3,
			body: 'ONE\ntwo\nthree\nFOUR',
			tags: ['agent'],
		})
		expect(session.state.draft.body).toBe(state.doc.body)
		expect(session.state.merged).toEqual({ by: 'agent' })
		expect(session.state.pending).toBe(false)
	})

	it('stops when the changes clash, and loses nothing', async () => {
		const { state, store, session, write } = server()
		write({ body: 'uno\ntwo\nthree\nfour' })
		session.edit({ body: typed })
		await wait(1000)
		expect(session.state.phase).toBe('conflict')
		session.edit({ body: `${typed}\nfive` })
		await wait(60_000)
		expect(state.requests).toHaveLength(1)
		expect(await session.flush()).toBe(false)
		expect(session.state.draft.body).toBe(`${typed}\nfive`)
		expect(store.unsaved()).toBe(true)
	})

	it('saves mine over it on request, keeping their other changes', async () => {
		const { state, session, write } = server()
		write({ body: 'uno\ntwo\nthree\nfour', title: 'Theirs' })
		session.edit({ body: typed })
		await wait(1000)
		session.keepMine()
		await wait(0)
		expect(state.doc).toMatchObject({ body: typed, title: 'Theirs' })
		expect(session.state.phase).toBe('idle')
	})

	it('takes theirs on request, setting mine aside', async () => {
		const { session, write } = server()
		const theirs = write({ body: 'uno\ntwo\nthree\nfour' })
		session.edit({ body: typed })
		await wait(1000)
		session.takeTheirs(typed)
		expect(session.state).toMatchObject({
			kept: typed,
			pending: false,
			draft: { body: theirs.body },
		})
	})

	it('treats two titles as a clash', async () => {
		const { session, write } = server()
		write({ title: 'Theirs' })
		session.edit({ title: 'Mine' })
		await wait(1000)
		expect(session.state.phase).toBe('conflict')
	})

	it('is adopted when idle, never when older or while typing', () => {
		const { session, write } = server()
		const newer = write({ body: 'from elsewhere' })
		session.receive(newer)
		expect(session.state.draft.body).toBe('from elsewhere')
		session.receive(doc)
		expect(session.state.draft.body).toBe('from elsewhere')
		session.edit({ body: 'typing' })
		session.receive(write({ body: 'again' }))
		expect(session.state.draft.body).toBe('typing')
	})
})

describe('an answer that never came', () => {
	it('keeps what someone else wrote on top of it', async () => {
		const { state, session, write } = server()
		state.failures = ['lost']
		session.edit({ body: 'ONE\ntwo\nthree\nfour' })
		await wait(1000)
		write({ tags: ['agent'], title: 'Theirs' })
		await wait(2000)
		expect(session.state.draft).toMatchObject({
			tags: ['agent'],
			title: 'Theirs',
		})
		session.edit({ tags: ['agent', 'mine'] })
		await wait(1000)
		expect(state.doc).toMatchObject({
			title: 'Theirs',
			tags: ['agent', 'mine'],
		})
	})

	it('keeps an undo when someone else wrote on top of the save', async () => {
		const { state, session, write } = server()
		state.failures = ['lost']
		session.edit({ body: 'ONE\ntwo\nthree\nfour' })
		await wait(1000)
		session.edit({ body: doc.body })
		write({ body: 'ONE\ntwo\nthree\nFOUR' })
		await wait(60_000)
		expect(state.doc.body).toBe('one\ntwo\nthree\nFOUR')
		expect(session.state.draft.body).toBe(state.doc.body)
	})

	it.each([
		['the next line', 'ONE\nTWO\nthree\nfour'],
		['a line further on', 'ONE\ntwo\nthree\nFOUR'],
	])('recognises its save under a change to %s', async (_, theirs) => {
		const { state, session, write } = server()
		state.failures = ['lost']
		session.edit({ body: 'ONE\ntwo\nthree\nfour' })
		await wait(1000)
		session.edit({ body: doc.body })
		write({ body: theirs })
		await wait(60_000)
		// Taken back, or put to the user: never silently undone
		const undone = session.state.draft.body.startsWith('one')
		expect(undone || session.state.phase === 'conflict').toBe(true)
	})

	it('still saves the undo of what may have landed', async () => {
		const { state, session } = server()
		state.failures = ['lost']
		session.edit({ body: 'typed', title: 'Typed' })
		await wait(1000)
		session.edit({ body: doc.body, title: doc.title })
		expect(session.state.pending).toBe(true)
		await wait(60_000)
		expect(state.doc).toMatchObject({ body: doc.body, title: doc.title })
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
	})
})

describe('hiding the page during a save', () => {
	const hide = async (before?: (s: ReturnType<typeof server>) => void) => {
		const s = server()
		s.state.slow = 1000
		before?.(s)
		s.session.edit({ body: `${doc.body} a` })
		await wait(1000)
		s.session.edit({ body: `${doc.body} a b` })
		s.session.leave()
		s.session.leave()
		return s
	}

	it('sends the rest on top of the running one, once', async () => {
		const { state, session } = await hide()
		expect(state.requests).toMatchObject([
			{ base_version: 1 },
			{ base_version: 2, body: `${doc.body} a b`, after: expect.any(String) },
		])
		await wait(60_000)
		expect(state.requests).toHaveLength(2)
		expect(state.doc).toMatchObject({ version: 3, body: `${doc.body} a b` })
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
		expect(session.state.merged).toBeUndefined()
	})

	it.each(['offline', 'lost'] as const)(
		'queues it normally when the running one is %s',
		async (failure) => {
			const { state, session } = await hide(
				({ state }) => (state.failures = [failure]),
			)
			await wait(60_000)
			expect(state.doc.body).toBe(`${doc.body} a b`)
			expect(session.state).toMatchObject({ phase: 'idle', pending: false })
		},
	)

	it('never writes over a title someone else set', async () => {
		const s = server()
		s.state.slow = 1000
		s.session.edit({ body: 'a' })
		await wait(1000)
		s.session.edit({ title: 'Mine' })
		s.session.leave()
		s.write({ title: 'Theirs' })
		await wait(60_000)
		expect(s.state.doc.title).toBe('Theirs')
	})

	it('never writes over a version someone else made', async () => {
		const { state, session, write } = await hide()
		write({ body: 'theirs' })
		await wait(60_000)
		expect(state.doc.body).toBe('theirs')
		expect(session.state.phase).toBe('conflict')
		expect(session.state.draft.body).toBe(`${doc.body} a b`)
	})
})

describe('a title cleared during its save', () => {
	it('returns as the one being saved', async () => {
		const { state, session } = server()
		state.slow = 1000
		session.edit({ title: 'New' })
		await wait(1000)
		session.edit({ title: '' })
		session.revertTitle()
		expect(session.state.draft.title).toBe('New')
		await wait(60_000)
		expect(state.doc.title).toBe('New')
	})

	it('clashes with another title while empty', async () => {
		const { session, write } = server()
		session.edit({ title: '', body: 'mine' })
		write({ title: 'Theirs' })
		await wait(1000)
		expect(session.state.phase).toBe('conflict')
		session.keepMine()
		await wait(1000)
		session.revertTitle()
		expect(session.state.draft.title).toBe('Theirs')
	})
})

describe('a value the server refuses', () => {
	const url = (named: boolean) => {
		const s = server()
		s.state.refuses = (patch) =>
			patch.properties?.Url === 'htt'
				? named
					? '"Url" takes an http URL'
					: 'Bad value'
				: undefined
		return s
	}

	it.each([true, false])(
		'does not hold the rest back (named: %s)',
		async (named) => {
			const { state, session } = url(named)
			session.edit({ body: 'a', properties: { Url: 'htt', Note: 'n' } })
			await wait(60_000)
			expect(state.requests.length).toBeLessThanOrEqual(2)
			expect(state.doc.body).toBe('a')
			expect(state.doc.properties?.Note).toBe(named ? 'n' : undefined)
			expect(session.state).toMatchObject({
				pending: true,
				invalid: { properties: true },
			})
			session.edit({ body: 'ab' })
			await wait(1000)
			expect(state.doc.body).toBe('ab')
			expect(session.state.invalid).toBeDefined()
			expect(await session.flush()).toBe(false)
			session.edit({ properties: { Url: 'https://a.test', Note: 'n' } })
			await wait(1000)
			expect(state.doc.properties).toEqual({
				Url: 'https://a.test',
				Note: 'n',
			})
			expect(session.state).toMatchObject({ pending: false })
			expect(session.state.invalid).toBeUndefined()
		},
	)
})

describe('while an input method composes', () => {
	it('merges only once it is done', async () => {
		const { state, session, write } = server()
		session.compose(true)
		write({ body: 'one\ntwo\nthree\nFOUR' })
		session.edit({ body: 'ONE\ntwo\nthree\nfour' })
		await wait(5000)
		expect(session.state.draft.body).toBe('ONE\ntwo\nthree\nfour')
		session.compose(false)
		await wait(0)
		expect(state.doc.body).toBe('ONE\ntwo\nthree\nFOUR')
		expect(session.state.draft.body).toBe(state.doc.body)
	})

	it('adopts a refetched version only afterwards', () => {
		const { session, write } = server()
		session.compose(true)
		session.receive(write({ body: 'newer' }))
		expect(session.state.draft.body).toBe(doc.body)
		session.compose(false)
		expect(session.state.draft.body).toBe('newer')
	})
})

describe('other views and pages', () => {
	it('hear of a cleared body on leaving', async () => {
		const { state, session, detach } = server()
		session.edit({ body: '' })
		await wait(1000)
		detach()
		await wait(0)
		expect(state.changes).toHaveBeenCalled()
	})

	it('hear of a restored version', () => {
		const { state, session, write } = server()
		session.restored(write({ body: 'old' }))
		expect(session.state.draft.body).toBe('old')
		expect(state.changes).toHaveBeenCalled()
	})

	it('mention text set aside on a page that was left', async () => {
		const { store, session, detach, write } = server()
		write({ body: 'theirs' })
		session.edit({ body: 'mine' })
		await wait(1000)
		session.takeTheirs('mine')
		expect(leftBehind(store)).toEqual([])
		detach()
		await wait(0)
		expect(leftBehind(store)).toMatchObject([
			{ id: 'a', text: expect.stringContaining('set aside') },
		])
	})
})

describe('a new page', () => {
	const blank: Doc = {
		...doc,
		id: '',
		version: 0,
		title: '',
		body: '',
		folderId: 'f1',
	}
	const start = () => {
		const { state, store } = server()
		const session = store.draft('k', () => blank)
		const detach = session.attach()
		return { state, store, session, detach }
	}
	const creates = (state: { requests: Record<string, unknown>[] }) =>
		state.requests.filter((r) => r.create).map((r) => r.create)

	it('makes nothing until something was put in', async () => {
		const { state, store, session, detach } = start()
		session.edit({ properties: { Done: false, Area: null, Links: [] } })
		session.edit({ title: '  ', body: ' \n' })
		await wait(20_000)
		expect(session.state.pending).toBe(false)
		detach()
		await wait(0)
		expect(state.requests).toEqual([])
		expect(store.get('k')).toBeUndefined()
	})

	it('is made once, and what is typed meanwhile follows', async () => {
		const { state, store, session } = start()
		state.slow = 3000
		session.edit({ body: 'a' })
		await wait(1000)
		session.edit({ body: 'ab' })
		await wait(1000)
		session.edit({ body: 'abc', title: 'Name' })
		await wait(10_000)
		expect(creates(state)).toEqual([
			{
				project: 'p',
				folder: 'f1',
				title: 'Untitled',
				body: 'a',
				tags: [],
				properties: {},
			},
		])
		expect(state.made).toHaveLength(1)
		expect(state.doc).toMatchObject({ title: 'Name', body: 'abc' })
		expect(session.state).toMatchObject({ pending: false, phase: 'idle' })
		expect(store.born.get('k')).toBe(state.doc.id)
		expect(store.get(state.doc.id)).toBe(session)
		expect(store.open(state.doc)).toBe(session)
	})

	it('keeps an empty title field for a page made without one', async () => {
		const { state, session } = start()
		session.edit({ body: 'a' })
		await wait(1000)
		session.revertTitle()
		expect(session.state.draft.title).toBe('')
		expect(session.unnamed).toBe(true)
		session.receive(state.doc)
		expect(session.state.draft.title).toBe('')
		expect(session.state.pending).toBe(false)
	})

	it('shows a title someone else gave a page that had none', async () => {
		const { state, session } = start()
		session.edit({ body: 'a' })
		await wait(1000)
		session.receive({ ...state.doc, version: 2, title: 'Theirs' })
		expect(session.state.draft.title).toBe('Theirs')
	})

	it('adopts the page when the answer was lost', async () => {
		const { state, session } = start()
		state.creates.push('lost')
		session.edit({ title: 'Name' })
		await wait(1000)
		expect(session.state.phase).toBe('retrying')
		session.edit({ title: 'Name two' })
		await wait(2000)
		await wait(2000)
		expect(state.made).toHaveLength(1)
		expect(session.id).toBe(state.made[0]?.id)
		expect(state.doc.title).toBe('Name two')
	})

	it('empties a page that was made after all', async () => {
		const { state, session } = start()
		state.creates.push('lost')
		session.edit({ body: 'a' })
		await wait(1000)
		session.edit({ body: '' })
		await wait(10_000)
		expect(state.doc).toMatchObject({ id: state.made[0]?.id, body: '' })
	})

	it('retries, keeping the text after leaving', async () => {
		const { state, store, session, detach } = start()
		state.creates.push('offline', 'offline')
		session.edit({ body: 'a' })
		await wait(1000)
		expect(session.state.phase).toBe('retrying')
		detach()
		await wait(0)
		expect(leftBehind(store)).toMatchObject([
			{ id: '', unmade: { key: 'k' }, text: '“Untitled” is not saved yet.' },
		])
		await wait(10_000)
		expect(state.made).toHaveLength(1)
		expect(state.doc.body).toBe('a')
		expect(leftBehind(store)).toEqual([])
		expect(store.get('k')).toBeUndefined()
	})

	it('drops a retry when the text is gone and nothing was made', async () => {
		const { state, session } = start()
		state.creates.push('offline')
		session.edit({ body: 'a' })
		await wait(1000)
		session.edit({ body: '' })
		await wait(10_000)
		expect(state.made).toEqual([])
		expect(session.state).toMatchObject({ pending: false, phase: 'idle' })
	})

	it('saves the rest when a value is refused', async () => {
		const { state, session } = start()
		state.creates.push('invalid')
		session.edit({ body: 'a', tags: ['x'] })
		await wait(1000)
		expect(state.made).toMatchObject([{ body: 'a', tags: [] }])
		expect(session.state.invalid?.message).toBe('tags: too long')
	})

	it('can be made elsewhere after the folder turns out to be gone', async () => {
		const { state, session } = start()
		state.creates.push('gone')
		session.edit({ body: 'a' })
		await wait(1000)
		expect(session.state).toMatchObject({ phase: 'failed', pending: true })
		await session.moveTo({ project: 'p', folderId: null })
		await wait(1000)
		expect(state.made).toMatchObject([{ folderId: null }])
	})

	it('is made when left before the pause is over', async () => {
		const { state, store, session, detach } = start()
		session.edit({ title: 'Quick' })
		detach()
		await wait(0)
		expect(state.made).toMatchObject([{ title: 'Quick' }])
		expect(store.get('k')).toBeUndefined()
	})

	it('goes out at once when the tab is hidden', () => {
		const { state, session } = start()
		session.edit({ title: 'Quick' })
		session.leave()
		expect(creates(state)).toHaveLength(1)
	})

	it('is made where it was last put', async () => {
		const { state, session } = start()
		await session.moveTo({ project: 'q', folderId: null })
		await wait(5000)
		expect(state.requests).toEqual([])
		session.edit({ body: 'a' })
		await wait(1000)
		expect(state.made).toMatchObject([{ project: 'q', folderId: null }])
		expect(state.moves).toEqual([])
	})

	it('moves a page put elsewhere while it was being made', async () => {
		const { state, session } = start()
		state.slow = 500
		session.edit({ body: 'a' })
		await wait(1000)
		void session.moveTo({ project: 'p', folderId: 'f2' })
		await wait(1000)
		expect(state.moves).toEqual([
			{ base_version: 1, project: 'p', folder: 'f2' },
		])
		expect(session.state.doc.folderId).toBe('f2')
		session.edit({ body: 'ab' })
		await wait(2000)
		expect(state.doc).toMatchObject({ body: 'ab', folderId: 'f2' })
	})

	it('moves a page that exists, saving first', async () => {
		const { state, session } = start()
		session.edit({ body: 'a' })
		await wait(1000)
		session.edit({ body: 'ab' })
		await session.moveTo({ project: 'p', folderId: 'f2' })
		expect(state.doc).toMatchObject({ body: 'ab', folderId: 'f2' })
		expect(session.state.unmoved).toBeUndefined()
		expect(state.made).toHaveLength(1)
	})
})

describe('more of a new page', () => {
	const blank: Doc = { ...doc, id: '', version: 0, title: '', body: '' }
	const start = () => {
		const { state, store, write } = server()
		const session = store.draft('k', () => blank)
		const detach = session.attach()
		return { state, store, session, detach, write }
	}

	it.each([
		['a tag', { tags: ['a'] }],
		['a value', { properties: { Done: true } }],
	])('is made for %s alone', async (_, typed) => {
		const { state, session } = start()
		session.edit(typed)
		await wait(1000)
		expect(state.made).toMatchObject([{ title: 'Untitled', ...typed }])
	})

	it('keeps what was typed after the create that got through', async () => {
		const { state, session, write } = start()
		state.creates.push('lost')
		session.edit({ body: 'one' })
		await wait(1000)
		session.edit({ body: 'one two' })
		write({ tags: ['agent'] })
		await wait(10_000)
		expect(state.doc).toMatchObject({ body: 'one two', tags: ['agent'] })
		expect(session.state.draft.tags).toEqual(['agent'])
		expect(session.state.phase).toBe('idle')
	})

	it('sends the rest on top of a create still running, both ways', async () => {
		const { state, session } = start()
		state.slow = 1000
		session.edit({ body: 'one' })
		await wait(1000)
		session.edit({ body: 'one two' })
		session.leave()
		session.leave()
		expect(state.requests).toMatchObject([
			{ create: { body: 'one' } },
			{ create: { body: 'one two' } },
			{ base_version: 1, body: 'one two', after: expect.any(String) },
		])
		await wait(60_000)
		expect(state.made).toHaveLength(1)
		expect(state.doc.body).toBe('one two')
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
		expect(session.state.merged).toBeUndefined()
	})

	it('sends the rest to a page made by a create never answered', async () => {
		const { state, session } = start()
		state.creates.push('lost')
		session.edit({ body: 'one' })
		await wait(1000)
		session.edit({ body: 'one two' })
		session.leave()
		await wait(60_000)
		expect(state.made).toHaveLength(1)
		expect(state.doc.body).toBe('one two')
		expect(session.state).toMatchObject({ phase: 'idle', pending: false })
	})

	it('puts a cleared title against a rename to the user', async () => {
		const { state, session, write } = start()
		session.edit({ title: 'Mine', body: 'a' })
		await wait(1000)
		session.edit({ title: '' })
		session.receive(write({ title: 'Theirs' }))
		expect(session.state.phase).toBe('conflict')
		session.keepMine()
		session.edit({ title: 'Typed since' })
		await wait(1000)
		expect(state.doc.title).toBe('Typed since')
	})

	it('says so when a page that was left could not be moved', async () => {
		const { state, store, session, detach } = start()
		session.edit({ body: 'a' })
		await wait(1000)
		void session.moveTo({ project: 'p', folderId: 'f2' })
		state.doc = { ...state.doc, version: 9, body: 'b' }
		session.edit({ body: 'mine' })
		detach()
		await wait(60_000)
		expect(leftBehind(store)).toHaveLength(1)
		const again = session.attach()
		again()
		await wait(0)
		expect(session.state.unmoved).toBeUndefined()
	})
})

describe('what got through unanswered', () => {
	it('is all recognised, when a smaller retry matches it too', async () => {
		const { state, session, write } = server()
		const body = 'one\ntwo\nthree'
		session.receive(write({ body }))
		state.failures = ['lost', 'offline']
		session.edit({ body: `${body} typed`, tags: ['a'] })
		await wait(1000)
		// Undone, so the retry carries the tags only
		session.edit({ body })
		await wait(2000)
		write({ body: `agent ${state.doc.body}` })
		await wait(60_000)
		expect(state.doc.body).toBe(`agent ${body}`)
		expect(session.state.draft.body).toBe(`agent ${body}`)
	})

	it('still moves where asked when the check after a create fails', async () => {
		const { state, store, write } = server()
		const session = store.draft('k', () => ({
			...doc,
			id: '',
			version: 0,
			title: '',
			body: '',
		}))
		session.attach()
		state.creates.push('lost')
		session.edit({ body: 'a' })
		await wait(1000)
		void session.moveTo({ project: 'p', folderId: 'f2' })
		write({ tags: ['agent'] })
		state.offline = 1
		await wait(60_000)
		expect(state.doc.folderId).toBe('f2')
	})
})

describe('a tab hidden more than once, then closed', () => {
	const blank: Doc = { ...doc, id: '', version: 0, title: '', body: '' }
	const drafted = () => {
		const { state, store } = server()
		const session = store.draft('k', () => blank)
		session.attach()
		return { state, session }
	}
	const close = async (state: { closed: boolean }, session: Session) => {
		session.leave()
		state.closed = true
		await wait(60_000)
	}

	it('sends what was typed since to a new page', async () => {
		const { state, session } = drafted()
		state.slow = 8000
		session.edit({ title: 'Title' })
		await wait(1000)
		session.leave()
		session.edit({ body: 'body' })
		await close(state, session)
		expect(state.doc).toMatchObject({ title: 'Title', body: 'body' })
		expect(state.made).toHaveLength(1)
	})

	it('sends what was typed since to an existing page', async () => {
		const { state, session } = server()
		state.slow = 8000
		session.edit({ body: 'one' })
		await wait(1000)
		session.edit({ body: 'one two' })
		session.leave()
		session.edit({ body: 'one two three' })
		session.leave()
		session.edit({ body: 'one two three four' })
		await close(state, session)
		expect(state.doc.body).toBe('one two three four')
	})

	it('makes the page while looking for an earlier create', async () => {
		const { state, session } = drafted()
		state.creates.push('offline')
		session.edit({ body: 'one' })
		await wait(1000)
		session.edit({ body: '' })
		state.reading = 8000
		await wait(3000)
		session.edit({ body: 'again' })
		await close(state, session)
		expect(state.made).toHaveLength(1)
		expect(state.doc.body).toBe('again')
	})
})

describe('a move whose answer is lost', () => {
	it('is found to have happened at the next lookup', async () => {
		const { state, session } = server()
		state.moveLost = 1
		state.offline = 1
		await session.moveTo({ project: 'p', folderId: 'f2' })
		await wait(60_000)
		expect(session.state.unmoved).toBeUndefined()
		expect(session.state.doc.folderId).toBe('f2')
		expect(session.state.phase).toBe('idle')
	})
})

describe('a create refused while one sent on a hide is still on its way', () => {
	it('waits for that one, so that a move is not lost', async () => {
		let made: Doc | undefined
		const gates: { ok(): void; fail(error: Error): void }[] = []
		const store = new Store({
			create: ({ id, title, body }) =>
				new Promise<Doc>((resolve, reject) => {
					if (made) return resolve(made)
					gates.push({
						ok: () => {
							made = { ...doc, id, title, body, version: 1 }
							resolve(made)
						},
						fail: reject,
					})
				}),
			get: async () => {
				if (!made) throw new ApiError(404, 'not_found', 'No page')
				return made
			},
			patch: async (_, { body }) => {
				if (!made) throw new ApiError(404, 'not_found', 'No page')
				return (made = {
					...made,
					body: body ?? made.body,
					version: made.version + 1,
				})
			},
			move: async (_, { folder }) =>
				(made = {
					...(made as Doc),
					folderId: folder,
					version: (made as Doc).version + 1,
				}),
		} as Partial<Backend> as Backend)
		const session = store.draft('new', () => ({
			...doc,
			id: '',
			version: 0,
			title: '',
			body: '',
		}))
		session.attach()
		session.edit({ body: 'a' })
		await vi.advanceTimersByTimeAsync(1000)
		session.edit({ body: 'ab' })
		session.leave()
		gates[0]?.fail(new TypeError('offline'))
		await vi.advanceTimersByTimeAsync(5000)
		gates[2]?.fail(new ApiError(422, 'invalid_input', 'bad'))
		await vi.advanceTimersByTimeAsync(0)
		gates[1]?.ok()
		session.edit({ body: '' })
		void session.moveTo({ project: 'p', folderId: 'f1' })
		await vi.advanceTimersByTimeAsync(120_000)
		expect(made?.folderId).toBe('f1')
	})
})

it('lets go of a refused value whose field or option is gone', async () => {
	vi.useFakeTimers()
	const fields = [
		{ id: 'f1', name: 'Size', type: 'select', options: ['S', 'M'] },
		{ id: 'f2', name: 'Note', type: 'text' },
	]
	let doc = {
		id: 'a',
		title: 'T',
		version: 1,
		body: '',
		tags: [],
		properties: { Size: 'S' },
		collection: { id: 'c', name: 'C', fields },
	} as unknown as Doc
	const store = new Store({
		get: async () => doc,
		source: async () => undefined,
		revision: async () => doc,
		patch: async (_, { properties, body }) => {
			const known = doc.collection?.fields.find((f) => f.name === 'Size')
			if (properties && 'Size' in properties && !known) {
				throw new ApiError(400, 'invalid_input', 'Unknown field "Size"')
			}
			doc = { ...doc, version: doc.version + 1, body: body ?? doc.body }
			return doc
		},
	} as Partial<Backend> as Backend)
	const session = store.open(doc)
	session.attach()
	// Removed elsewhere while it is changed here
	doc = {
		...doc,
		properties: {},
		collection: { id: 'c', name: 'C', fields: fields.slice(1) as never },
	}
	session.edit({ body: 'text', properties: { Size: 'M' } })
	await vi.advanceTimersByTimeAsync(60_000)
	expect(doc.body).toBe('text')
	expect(session.state).toMatchObject({ phase: 'idle', pending: false })
	expect(session.state.invalid).toBeUndefined()
})

// A field added to a session must be kept over a reload, or be listed here
it('keeps every field of a session over a reload, but the passing ones', () => {
	vi.useFakeTimers()
	const held = {
		key: 'a',
		user: 'ann',
		newPage: { id: 'n', write_id: 'w' },
		unnamed: true,
		unsure: true,
		creates: [] as string[],
		looking: true,
		base: { title: 'b', body: '', tags: [], properties: {} },
		saved: { title: 's', body: '', tags: [], properties: {} },
		refused: { tags: ['r'] },
		reason: 'why',
		place: undefined,
		unanswered: [{ patch: { body: 'x' }, version: 2, token: 't' }],
	}
	const passing = [
		// Given to the constructor, or counted here
		'store',
		'state',
		'rev',
		'onDevice',
		'outgoing',
		'halted',
		'carried',
		// Of requests running, kept as `unanswered`
		'token',
		'sending',
		'extras',
		'asking',
		'resends',
		'inflight',
		'waiting',
		'moves',
		// Methods
		'attach',
		'discard',
		'flush',
		'retryNow',
		// Of the page as it is on screen
		'attached',
		'stale',
		'composing',
		'composed',
		'missed',
		'timer',
		'dirtySince',
		'failures',
		'early',
		// Only clears the note of a move that seemed to fail, which leaving
		// clears too
		'wanted',
	]
	const store = new Store({} as Backend)
	const doc = {
		id: 'a',
		title: 'T',
		version: 1,
		body: '',
		tags: [],
		properties: {},
	} as unknown as Doc
	const session = store.open(doc)
	expect(Object.keys(session).sort()).toEqual(
		[...Object.keys(held), ...passing].sort(),
	)
	Object.assign(session, held)
	const copy = new Store({} as Backend).revive({
		...structuredClone(session.snapshot()),
		error: '',
	} as Held)
	for (const [name, value] of Object.entries(held)) {
		expect([name, copy[name as keyof typeof copy]]).toEqual([name, value])
	}
})

// Checked by the types: every part of the state is kept, or passes
const STATE: Record<keyof State, 'kept' | 'passing'> = {
	doc: 'kept',
	draft: 'kept',
	phase: 'kept',
	theirs: 'kept',
	error: 'kept',
	kept: 'kept',
	unmoved: 'kept',
	// Worked out again
	pending: 'passing',
	invalid: 'passing',
	// A note that goes by itself
	merged: 'passing',
}
void STATE
