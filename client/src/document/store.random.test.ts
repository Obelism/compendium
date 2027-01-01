import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ApiError, type Doc } from '../api'
import { keepDrafts, type Draft, type Tabs, type Vault } from './drafts'
import { Store, type Backend, type Save, type Session } from './store'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const LINES = 8

// Every typed or remote edit is a token, so its loss or return shows
const tokens = ({ title, body, tags }: Pick<Doc, 'title' | 'body' | 'tags'>) =>
	new Set(`${title} ${body} ${tags.join(' ')}`.match(/[MO]\d+;/g))

// A tab that is gone hears nothing more
const never = <T>() => new Promise<T>(() => {})
// What typing may go with a tab that is killed: stored within 200ms, on disk
// within another 100
const WINDOW = 300

type Tab = {
	store: Store
	drafts?: ReturnType<typeof keepDrafts>
	dead: boolean
	unheard?: boolean
	die: () => void
	writes: Set<ReturnType<typeof setTimeout>>
	session?: Session
	detach?: () => void
}

// `drafted`: the page does not exist until the session makes it.
// `closing`: the tab ends up closed, and only what was already sent arrives.
// `copied`: pages open from a local copy that may be old, and a sync delivers
// others' writes late. `restarting`: tabs keep drafts, and are killed, closed,
// opened beside one another and long offline
async function run(
	seed: number,
	drafted = false,
	closing = false,
	copied = false,
	restarting = false,
) {
	let state = seed * 7919 + 1
	const random = (n: number) => (state = (state * 48271) % 2147483647) % n
	const wait = (ms = random(600)) => vi.advanceTimersByTimeAsync(ms)
	const delay = () =>
		new Promise((done) =>
			setTimeout(done, random(faults && !random(6) ? 8000 : 600)),
		)
	let arrival = 0
	let closed = false
	let offline = false
	// When the last create or move arrives, and the last before a tab went
	let latest = 0
	let floor = 0
	// Who is asking
	let caller: Tab | undefined
	// The way to the server, which keeps the order when the tab is closing
	// `ordered`: a create or move. A gone tab's may not arrive after a later
	// tab's requests, which nothing guards against. A save may, however late
	const transit = async (ordered = false) => {
		if (closed) return never<undefined>()
		const tab = caller
		let at = Date.now() + random(faults && !random(6) ? 8000 : 600)
		if (closing) at = arrival = Math.max(arrival, at)
		if (restarting) {
			at = Math.max(at, floor)
			if (ordered) latest = Math.max(latest, at)
		}
		await new Promise<void>((done) => setTimeout(done, at - Date.now()))
		if (tab?.dead && !ordered && !random(4)) {
			await new Promise((done) => setTimeout(done, random(60_000)))
		}
		// What a tab had under way when it went may or may not arrive. Of a new
		// page the device never held, it would be a second page, unmodelled here
		if (tab?.dead && (random(2) || tab.unheard)) await never()
		if (offline) throw new TypeError('offline')
	}
	// The way back, which a closed tab never sees
	const answer = async () => {
		await delay()
		if (closed) await new Promise(() => {})
	}

	let server = {
		id: 'a',
		title: 'T',
		project: 'p',
		version: 1,
		tags: [] as string[],
		properties: {},
		body: Array.from({ length: LINES }, (_, i) => `L${i}`).join('\n'),
	} as unknown as Doc
	const revisions = new Map<number, Doc>()
	const blank = {
		...server,
		id: '',
		title: '',
		version: 0,
		body: '',
		folderId: null,
	}
	let made = !drafted
	// Of the write that made the newest version
	let token = ''
	let wanted: string | null = null
	let ours = 0
	// A move not answered yet, and the version the last one made
	let moving = 0
	let movedTo = 0
	let faults = true
	// Tabs killed or closed
	let ended = 0
	let count = 0
	const bad: string[] = []
	const mine = new Set<string>()
	const others = new Set<string>()
	const titled = new Set<string>()
	// Saves sent before the record that holds them was on the disk, and what
	// they had if the tab was killed in between
	const early: { tab: Tab; stored: number; tokens: Set<string> }[] = []
	const unrecorded = new Set<string>()
	// Given up by the user's own choice
	const waived = new Set<string>()
	const waive = (doc: Doc) => {
		for (const token of tokens(doc)) waived.add(token)
	}
	// Every state the server had, which a copy may still hold
	const past: Doc[] = drafted ? [] : [server]
	const write = (patch: Partial<Doc>, by = '') => {
		token = by
		server = { ...server, ...patch, version: server.version + 1 }
		revisions.set(server.version, server)
		past.push(server)
	}

	const missing = (id: string) => {
		if (!made || id !== server.id) {
			throw new ApiError(404, 'not_found', 'No page')
		}
	}

	const backend: Backend = {
		create: async (sent) => {
			await transit(true)
			const fault = faults ? random(8) : 99
			if (fault === 0) throw new TypeError('offline')
			if (made) {
				if (sent.id !== server.id) bad.push('made twice')
			} else {
				// A refusal by chance, while a gone tab's create is under way, is
				// one no real server gives
				if (fault === 1 && !closing && !ended)
					throw new ApiError(422, 'invalid_input', 'bad')
				if (!sent.title.trim()) bad.push('made without a title')
				const empty = !sent.body.trim() && !sent.tags.length
				if (sent.title === 'Untitled' && empty) bad.push('made empty')
				made = true
				token = sent.write_id
				server = {
					...blank,
					id: sent.id,
					version: 1,
					title: sent.title,
					body: sent.body,
					tags: sent.tags,
					folderId: sent.folder || null,
				}
				revisions.set(1, server)
				past.push(server)
				ours = 1
			}
			const saved = server
			await answer()
			if (fault === 2 || fault === 3) throw new TypeError('lost')
			return saved
		},
		move: async (_, { base_version, folder }) => {
			moving++
			try {
				await transit(true)
				const fault = faults ? random(10) : 99
				if (fault === 0) throw new TypeError('offline')
				if (base_version !== server.version) {
					throw new ApiError(409, 'conflict', 'Stale')
				}
				write({ folderId: folder || null })
				movedTo = server.version
				const saved = server
				await answer()
				if (fault === 1) throw new TypeError('lost')
				return saved
			} finally {
				moving--
			}
		},
		get: async (id) => {
			await transit()
			if (faults && !random(7)) throw new TypeError('offline')
			missing(id)
			return server
		},
		source: async () => 'mcp',
		revision: async (_, version) => {
			const asking = caller
			await transit()
			const found = revisions.get(version)
			if (!found) {
				// Accepted in an open tab: a save without an answer that landed and
				// was thinned out can't be told from one that did not, so what it
				// had and was deleted since may come back
				const open = asking?.store.get(server.id)
				if (restarting && open && !open['carried']) {
					for (const { patch } of open.snapshot()?.unanswered ?? []) {
						for (const old of tokens({ ...blank, ...patch } as Doc)) {
							if (!mine.has(old) && !tokens(server).has(old)) waived.add(old)
						}
					}
				}
				throw new ApiError(404, 'not_found', 'Gone')
			}
			return found
		},
		patch: async (id, { base_version, write_id, ...rest }: Save) => {
			const { after_write_id: after, ...patch } = rest
			if (restarting && caller) {
				early.push({
					tab: caller,
					stored: diskAt,
					tokens: tokens({ title: '', body: '', tags: [], ...patch }),
				})
			}
			await transit()
			const fault = faults ? random(14) : 99
			if (fault === 0) throw new TypeError('offline')
			if (fault === 1 && !closing)
				throw new ApiError(422, 'invalid_input', 'bad')
			missing(id)
			if (base_version !== server.version || (after && after !== token)) {
				throw new ApiError(409, 'conflict', 'Stale')
			}
			const before = server
			write(
				{
					...(patch as Partial<Doc>),
					...(patch.title && { title: patch.title.trim() }),
				},
				write_id,
			)
			// The server thins out our previous save
			if (ours > 1 && ours === server.version - 1) revisions.delete(ours)
			ours = server.version
			for (const gone of tokens(before)) {
				if (!others.has(gone) || tokens(server).has(gone)) continue
				if (!waived.has(gone)) bad.push(`overwrote ${gone}`)
			}
			const saved = server
			await answer()
			if (fault === 2) throw new TypeError('lost')
			return saved
		},
	}

	// A move that failed and was said to
	let gaveUp = false

	const disk = new Map<string, Draft>()
	let diskAt = 0
	const locks = new Map<string, Tab>()
	let queue = Promise.resolve()
	const live: Tab[] = []

	const vaultFor = (tab: Tab): Vault => ({
		// As IndexedDB: after the writes begun before it
		all: async () => {
			if (tab.dead) return never<Draft[]>()
			const left = diskAt - Date.now()
			if (left >= 0) await new Promise((done) => setTimeout(done, left))
			return structuredClone([...disk.values()])
		},
		write: (put, remove) => {
			if (tab.dead) return never<undefined>()
			const record = put && structuredClone(put)
			diskAt = Math.max(diskAt, Date.now() + random(100))
			return new Promise((done) => {
				const write = setTimeout(() => {
					tab.writes.delete(write)
					if (remove) disk.delete(remove)
					if (record) disk.set(record.sid, record)
					done()
				}, diskAt - Date.now())
				tab.writes.add(write)
			})
		},
	})
	const tabsFor = (tab: Tab, died: Promise<void>): Tabs => ({
		exclusive: (work) =>
			(queue = queue.then(() => Promise.race([work(), died]))),
		held: async () => [...locks.keys()],
		hold: async (name) => {
			if (!tab.dead) locks.set(name, tab)
			return () => locks.delete(name)
		},
	})

	const openTab = () => {
		const tab = { dead: false, writes: new Set() } as unknown as Tab
		const died = new Promise<void>((done) => (tab.die = done))
		const asked = Object.fromEntries(
			Object.entries(backend).map(([name, ask]) => [
				name,
				(...args: never[]) => {
					if (tab.dead) return never()
					caller = tab
					const answered = (ask as (...a: never[]) => Promise<unknown>)(...args)
					caller = undefined
					return answered.then(
						(value) => (tab.dead ? never() : value),
						(error) => (tab.dead ? never() : Promise.reject(error)),
					)
				},
			]),
		) as unknown as Backend
		tab.store = new Store(
			restarting ? asked : backend,
			() => {},
			() => (restarting ? 'u' : undefined),
		)
		tab.store.subscribe(() => {
			if (!tab.dead) gaveUp ||= tab.store.all().some((s) => !!s.state.unmoved)
		})
		if (restarting) {
			tab.drafts = keepDrafts(tab.store, vaultFor(tab), tabsFor(tab, died))
		}
		live.push(tab)
		return tab
	}
	let tab = openTab()
	let store = tab.store
	const find = () => store.get(server.id) ?? store.get('new')
	let session!: Session
	let detach: (() => void) | undefined
	const mount = () => {
		const found = find()
		// A draft that was discarded, which nothing typed may go down with
		if (!found && !made && session && tokens(session.state.draft).size) {
			bad.push('discarded text')
		}
		if (!found && !made) wanted = null
		const held = copied ? (past[random(past.length)] as Doc) : server
		session =
			found ?? (made ? store.open(held) : store.draft('new', () => blank))
		detach = session.attach()
		if (session.id) session.receive(held)
	}

	// What a sync fetched arrives later, when more may have been written
	const deliver = () => {
		const row = server
		setTimeout(() => detach && session.id && session.receive(row), random(4000))
	}

	// What was typed or deleted lately
	const lately: { at: number; tokens: string[] }[] = []
	const did = (...tokens: string[]) => {
		lately.push({ at: Date.now(), tokens })
	}
	let movedAt = 0

	const typed: string[] = []
	const add = (body: string) => {
		const lines = body.split('\n')
		lines[random(lines.length)] += `M${count};`
		return lines.join('\n')
	}
	const type = (kind: number) => {
		const token = `M${++count};`
		const { title, body, tags } = session.state.draft
		typed.push(token)
		mine.add(token)
		did(token)
		if (kind === 0) titled.add(token)
		session.edit(
			kind === 0
				? { title: title + token }
				: kind === 1
					? { tags: [...tags, token] }
					: { body: add(body) },
		)
	}
	const undo = () => {
		const token = typed.pop()
		const { title, body, tags } = session.state.draft
		if (!token || !tokens(session.state.draft).has(token)) return
		mine.delete(token)
		did(token)
		// An emptied title is never saved: the last one sent stays, with whatever
		// had been deleted from it since
		if (title.includes(token) && !title.replace(token, '').trim()) {
			for (const old of titled) if (!mine.has(old)) waived.add(old)
		}
		session.edit({
			title: title.replace(token, ''),
			body: body.replace(token, ''),
			tags: tags.filter((tag) => tag !== token),
		})
	}
	const elsewhere = () => {
		const token = `O${++count};`
		others.add(token)
		const kind = random(8)
		write(
			kind === 0
				? { title: server.title + token }
				: kind === 1
					? { tags: [...server.tags, token] }
					: { body: server.body.replace(/$/m, token) },
		)
	}
	const resolve = () => {
		const { state } = session
		if (state.phase !== 'conflict') return
		// An old copy can show again what was removed since, and choosing with
		// it on the page is choosing it
		if (copied || restarting) {
			for (const token of tokens(state.draft)) {
				if (!mine.has(token)) waived.add(token)
			}
		}
		waive(state.theirs)
		if (random(2)) {
			waive(server)
			session.keepMine()
		} else {
			const { title, body, tags } = state.draft
			session.takeTheirs(`${title} ${body} ${tags.join(' ')}`)
		}
	}
	// Everything on the page goes, as with select all and delete
	const wipe = () => {
		const { title, body, tags } = session.state.draft
		did(...tokens(session.state.draft))
		for (const token of tokens(session.state.draft)) {
			if (others.has(token)) waived.add(token)
			else mine.delete(token)
		}
		// An emptied title is never saved
		if (title) for (const old of titled) if (!mine.has(old)) waived.add(old)
		if (!title && !body && !tags.length) return
		session.edit({ title: '', body: '', tags: [] })
	}
	const clearTitle = () => {
		const before = tokens({ ...session.state.draft, body: '', tags: [] })
		did(...before)
		session.edit({ title: '' })
		session.revertTitle()
		const back = tokens({ ...session.state.draft, body: '', tags: [] })
		for (const token of before) {
			if (back.has(token)) continue
			mine.delete(token)
			waived.add(token)
		}
		// A revert types nothing: with writes of gone tabs still arriving, whether
		// an old title stays is theirs to decide
		for (const token of back) {
			if (restarting) waived.add(token)
			else if (token.startsWith('M')) mine.add(token)
		}
		did(...back)
	}

	// Another tab, or a record no tab has taken up, still had a move to make
	// when the last was chosen: which of the two lands last is not defined
	let contested = false
	const rivals = () =>
		live.some(
			(other) =>
				other !== tab && other.store.all().some((s) => !!s.snapshot()?.place),
		) ||
		[...disk.values()].some(
			(record) =>
				record.place &&
				![...locks].some(
					([name, held]) =>
						held === tab && name.startsWith('kb-draft:' + record.sid),
				),
		)

	const move = () => {
		contested = rivals()
		wanted = random(3) ? `f${random(3)}` : null
		gaveUp = false
		movedAt = Date.now()
		const from = session
		void from.moveTo({ project: 'p', folderId: wanted }).then(() => {
			gaveUp ||= !!from.state.unmoved
		})
	}

	const close = async () => {
		faults = false
		const draft = session.state.draft
		const { phase } = session.state
		if (phase === 'conflict' || phase === 'failed')
			return [`closed in ${phase}`]
		// Known: a move carries no write token, so text typed while one is under
		// way has nothing to be saved on top of
		const unheard = moving > 0 || session.state.doc.version < movedTo
		find()?.leave()
		closed = true
		await wait(600_000)
		if (unheard) return []
		const title = draft.title.trim()
		if (!made) {
			return title || draft.body.trim() || draft.tags.length
				? ['closed: never made']
				: []
		}
		const problems: string[] = []
		if (server.body !== draft.body) problems.push('closed: body')
		if (title && server.title !== title) problems.push('closed: title')
		if (String(server.tags) !== String(draft.tags)) {
			problems.push('closed: tags')
		}
		return problems
	}

	const away = () => {
		tab.session = session
		tab.detach = detach
	}
	const back = (to: Tab) => {
		tab = to
		store = to.store
		session = to.session as Session
		detach = to.detach
	}
	const gone = (old: Tab) => {
		ended++
		floor = latest
		old.dead = true
		old.die()
		for (const [name, held] of locks) if (held === old) locks.delete(name)
		live.splice(live.indexOf(old), 1)
	}
	// Without a word
	const kill = (old: Tab) => {
		for (const write of old.writes) clearTimeout(write)
		for (const { at, tokens } of lately) {
			if (at > Date.now() - WINDOW) for (const t of tokens) waived.add(t)
		}
		// A place chosen just now may not have been stored
		if (movedAt > Date.now() - WINDOW) gaveUp = true
		old.unheard = !made && !disk.size
		for (const sent of early) {
			if (sent.tab !== old || sent.stored < Date.now()) continue
			for (const t of sent.tokens) unrecorded.add(t)
		}
		gone(old)
	}
	// With a pagehide, which the disk still takes
	const shut = (old: Tab) => {
		void old.drafts?.flush()
		for (const open of old.store.all()) open.leave()
		gone(old)
	}
	const start = async () => {
		const next = openTab()
		await Promise.all([next.drafts?.restore(), wait(1000)])
		back(next)
		detach = undefined
		session = undefined as unknown as Session
		mount()
	}
	const restart = async (end: (old: Tab) => void) => {
		away()
		end(tab)
		// Another takes over, which may already be there
		const other = live[random(live.length + 1)]
		if (other) {
			back(other)
			await Promise.all([other.drafts?.restore(), wait(500)])
		} else await start()
	}
	const beside = async () => {
		if (!made || !session.id) return
		away()
		if (live.length > 1 && random(2)) {
			back(live[random(live.length)] as Tab)
		} else if (live.length < 3) await start()
	}
	const connect = () => {
		offline = !offline && !random(2)
		if (offline) return
		for (const open of live) for (const s of open.store.all()) s.retryNow()
	}

	const actions: [number, () => unknown][] = [
		[18, () => detach && type(random(8))],
		[10, () => detach && undo()],
		// A closing tab cannot get its text past someone else's change, nor past a
		// move that is under way
		[closing ? 0 : 12, () => session.id && elsewhere()],
		[drafted ? 5 : 0, () => detach && !(closing && session.id) && move()],
		[closing ? 16 : 6, () => session.leave()],
		[3, () => detach && wipe()],
		[3, () => session.compose(!random(2))],
		[4, () => void session.flush()],
		[6, () => detach && session.id && session.receive(server)],
		[
			4,
			() => {
				if (!detach) return mount()
				detach()
				detach = undefined
			},
		],
		[6, () => detach && resolve()],
		[1, () => detach && clearTitle()],
	]
	if (copied) actions.push([8, () => detach && session.id && deliver()])
	if (restarting) {
		actions.push(
			[4, () => restart(kill)],
			[2, () => restart(shut)],
			[3, beside],
			[3, connect],
			// Hours, or days, away
			[1, () => wait(random(5) ? 600_000 : 3_600_000)],
		)
	}
	// Something for the copy to be behind
	if (copied && !drafted) for (let i = random(4); i; i--) elsewhere()
	mount()
	const steps = closing ? 2 + random(60) : 80
	for (let i = 0; i < steps && !bad.length; i++) {
		const sum = actions.reduce((all, [weight]) => all + weight, 0)
		let pick = random(sum)
		await actions.find(([weight]) => (pick -= weight) < 0)?.[1]()
		await wait(random(3) ? random(1500) : 0)
	}

	if (closing) return bad.length ? bad : close()

	if (restarting) {
		faults = offline = false
		// A fresh tab each time, until the device holds nothing
		const settle = (left: Session) => {
			left.compose(false)
			const { state } = left
			if (state.phase === 'conflict') {
				for (const token of tokens(state.draft)) {
					if (!mine.has(token)) waived.add(token)
				}
				waive(state.theirs)
				waive(server)
				left.keepMine()
			} else if (state.phase === 'failed') left.edit({})
			if (state.kept) {
				for (const token of tokens({ ...server, body: state.kept })) {
					waived.add(token)
				}
				left.discardKept()
			}
		}
		for (let i = 0; i < 30; i++) {
			for (const open of [...live]) {
				// Again, as what a conflict was stored against may be old by now
				for (let choice = 0; choice < 4; choice++) {
					await wait(600_000)
					open.store.all().forEach(settle)
				}
				await wait(600_000)
				shut(open)
			}
			await wait(1000)
			if (!disk.size) break
			await start()
		}
		if (disk.size) bad.push('still on the device')
		if (
			drafted &&
			made &&
			!gaveUp &&
			!contested &&
			wanted !== server.folderId
		) {
			bad.push(`not moved to ${wanted}`)
		}
		const have = tokens(server)
		for (const token of [...mine, ...have]) {
			if (waived.has(token)) continue
			if (mine.has(token) && !have.has(token)) bad.push(`lost ${token}`)
			const back = token.startsWith('M') && !mine.has(token)
			if (back && !unrecorded.has(token)) bad.push(`kept ${token}`)
		}
		return bad
	}

	faults = false
	session.compose(false)
	await wait(600_000)
	if (detach && session.id) session.receive(server)
	await wait(600_000)

	const left = find()
	if (drafted && made && !gaveUp && !bad.length) {
		if (wanted !== server.folderId) bad.push(`not moved to ${wanted}`)
	}
	if (left) {
		const { phase, pending, draft, kept } = left.state
		if (phase === 'conflict' || phase === 'failed') return bad
		if (pending) bad.push(`stuck pending in ${phase}`)
		if (!made) {
			if (tokens(draft).size) bad.push('never made')
		} else if (detach && draft.body !== server.body) {
			bad.push('draft is not saved')
		}
		const due = !kept && !left.state.unmoved
		if (!detach && due) bad.push('session not removed')
	}
	// Gone without ever having had anything put in
	if (!left && !made && tokens(session.state.draft).size) {
		bad.push('discarded text')
	}
	const kept = left?.state.kept ?? ''
	const have = tokens(server)
	for (const token of [...mine, ...have]) {
		if (kept.includes(token) || waived.has(token)) continue
		if (mine.has(token) && !have.has(token)) bad.push(`lost ${token}`)
		if (token.startsWith('M') && !mine.has(token)) bad.push(`kept ${token}`)
	}
	return bad
}

const SEEDS = Number(import.meta.env.SEEDS ?? 500)

it.each([
	['pages', false],
	['new pages', true],
])(
	`keeps text over ${SEEDS} random sessions of restarts on %s`,
	async (_, drafted) => {
		const failures: string[] = []
		for (let seed = 1; seed <= SEEDS; seed++) {
			vi.clearAllTimers()
			const found = await run(seed, drafted, false, false, true)
			for (const problem of found) failures.push(`seed ${seed}: ${problem}`)
		}
		expect(failures.slice(0, 5)).toEqual([])
	},
	Math.max(120_000, SEEDS * 100),
)

it.each([
	['pages', false, false, false],
	['new pages', true, false, false],
	['pages that are closed', false, true, false],
	['new pages that are closed', true, true, false],
	// None closing: a closing tab cannot get past an old copy, as with any
	// other's change
	['pages opened from a stale copy', false, false, true],
	['new pages with a copy that lags', true, false, true],
])(
	`loses nothing over ${SEEDS} random sessions on %s`,
	async (_, drafted, closing, copied) => {
		const failures: string[] = []
		for (let seed = 1; seed <= SEEDS; seed++) {
			vi.clearAllTimers()
			for (const problem of await run(seed, drafted, closing, copied)) {
				failures.push(`seed ${seed}: ${problem}`)
			}
		}
		expect(failures.slice(0, 5)).toEqual([])
	},
	Math.max(60_000, SEEDS * 100),
)
