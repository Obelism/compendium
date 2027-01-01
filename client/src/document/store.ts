import { newId, TOKEN_LENGTH } from '../../../src/service/shared'
import { visibleValue } from '../../../src/service/values'
import { ApiError, message, type Doc } from '../api'
import {
	applyPatch,
	blamed,
	changes,
	emptied,
	fieldsOf,
	holds,
	isEmpty,
	joinPatches,
	mergeFields,
	same,
	stored,
	withhold,
	type Fields,
	type Patch,
} from './fields'

export const DEBOUNCE = 1000
export const MAX_WAIT = 10_000
const RETRY = 2000
const RETRY_MAX = 30_000
const INVALID = [400, 413, 422]
// Writes without an answer that are remembered
const DOUBTS = 8

export type Save = Patch & {
	base_version: number
	// Of this save, and of the one it must directly follow
	write_id: string
	after_write_id?: string
}

export type New = {
	id: string
	write_id: string
	project: string
	folder?: string
	collection?: string
	title: string
	body: string
	tags: string[]
	properties: Fields['properties']
}

export type Place = { project: string; folderId: string | null }

export type Move = { base_version: number; project: string; folder: string }

export type Backend = {
	// Returns the document as it is when an earlier send of this id made it
	// `user` typed what is written, and nobody else may save it
	create(body: New, user?: string): Promise<Doc>
	move(id: string, body: Move, user?: string): Promise<Doc>
	get(id: string): Promise<Doc>
	patch(id: string, body: Save, user?: string): Promise<Doc>
	revision(
		id: string,
		version: number,
	): Promise<Pick<Doc, 'title' | 'body' | 'tags' | 'properties'>>
	// Who saved the newest version, for the merge message
	source(id: string): Promise<string | undefined>
}

type Status =
	| { phase: 'idle' | 'saving' | 'retrying' | 'failed'; theirs?: undefined }
	| { phase: 'conflict'; theirs: Doc }

export type Phase = Status['phase']

type Base = {
	doc: Doc
	draft: Fields
	// Something typed is not, or may not be, on the server
	pending: boolean
	error: string
	// Values the server refused, which are left out of saves until changed
	invalid?: { message: string; properties: boolean }
	// Text set aside after a conflict
	kept: string
	merged?: { by: 'agent' | 'person' }
	// Why a page is not where it was asked to be
	unmoved?: string
}

export type State = Base & Status

type Change = Partial<Base> & (Status | { phase?: undefined })

// A write on its way. `patch` is all it leaves changed from what was saved, and
// `version` the only one it can make.
type Write = { patch: Patch; version: number; token: string }

// A save sent on top of another that has not been answered
type Extra = Write & {
	after?: string
	early?: boolean
	done: Promise<Doc>
	// Known before its turn to be settled: did not land, or may not have
	failed?: 'refused' | 'unanswered'
}

// What came of the extra saves: the last known to have landed, and those that
// may have after it
type Outcome = { landed?: Write & { doc: Doc }; open: Write[] }

// Anything someone put in
const hasContent = ({ title, body, tags, properties }: Patch) =>
	!!(
		title?.trim() ||
		body?.trim() ||
		tags?.length ||
		Object.values(properties ?? {}).some(
			(value) =>
				value !== null &&
				value !== false &&
				value !== '' &&
				!(Array.isArray(value) && !value.length),
		)
	)

// A session with text not saved, as kept on the device over a reload
export type Held = {
	key: string
	user?: string
	doc: Doc
	draft: Fields
	base: Fields
	saved: Fields
	refused: Patch
	reason: string
	kept: string
	error: string
	theirs?: Doc
	unmoved?: string
	// A move still to be made
	place?: Place
	newPage: { id: string; write_id: string }
	unnamed: boolean
	unsure: boolean
	creates: string[]
	looking: boolean
	// Writes sent, of which no answer is known
	unanswered: Write[]
}

// The status of an answer that says no for good
const refusal = (thrown: unknown) => {
	const status = thrown instanceof ApiError ? thrown.status : 0
	// 401: signing in again gets it through
	return status >= 400 && status < 500 && ![401, 408, 429].includes(status)
		? status
		: 0
}

const at = (doc: Doc, { project, folderId }: Place) =>
	doc.project === project && doc.folderId === folderId

export const titleOf = ({ state }: Session) =>
	state.draft.title.trim() || state.doc.title || 'Untitled'

// Refused values the collection can no longer take at all, which nobody could
// change: the field or the option is gone
const goneValues = (
	{ collection }: Doc,
	{ properties = {} }: Patch,
): string[] =>
	// Without a name it is not known yet
	collection?.name
		? Object.entries(properties)
				.filter(([name, value]) => {
					const field = collection.fields.find((f) => f.name === name)
					return (
						!field ||
						(value !== null && !same(visibleValue(field, value), value))
					)
				})
				.map(([name]) => name)
		: []

const without = (properties: Fields['properties'], names: string[]) =>
	Object.fromEntries(
		Object.entries(properties).filter(([name]) => !names.includes(name)),
	)

export class Session {
	state: State
	// A page made without a title, until one is saved
	unnamed = false
	user?: string
	// Counts changes, so that storing sees what it is behind on
	rev = 0
	// What it has unsent is stored
	onDevice = false
	// Counts writes sent, so that each is stored before its request leaves
	outgoing = 0
	// Sends nothing more, and is no longer the store's
	halted = false
	// Carried on from a record
	private carried = false
	// Lookups that may still be ahead of a create a closed tab sent
	private early = 0
	private place?: Place
	private moves = 0
	// Choices not carried out yet
	private waiting = 0
	// What a new page will be, the same however often it is sent
	private newPage = { id: newId(), write_id: newId(TOKEN_LENGTH) }
	// A create is on its way, or got no answer
	private unsure = false
	// Of the save now running
	private token = ''
	// The server's values, and the same as typed here before it normalised them
	private base: Fields
	private saved: Fields
	private timer?: ReturnType<typeof setTimeout>
	private dirtySince = 0
	private failures = 0
	private refused: Patch = {}
	private reason = ''
	private sending?: Patch
	private extras: Extra[] = []
	// Sent without an answer, so any of them may have landed
	private unanswered: Write[] = []
	// The creates sent for a page not known to exist, and the one just sent
	private creates: string[] = []
	private asking?: string
	private resends: Promise<unknown>[] = []
	// A lookup failed and is still owed
	private looking = false
	// Where a move that seemed to fail was headed
	private wanted?: Place
	private inflight?: Promise<void>
	private attached = 0
	// Other views have not seen the saved text
	private stale = false
	// Set while an input method is composing
	private composing?: Promise<void>
	private composed?: () => void
	private missed?: Doc

	constructor(
		doc: Doc,
		private store: Store,
		// Stays the same when a new page gets its id
		readonly key = doc.id,
	) {
		this.user = store.user()
		this.base = this.saved = fieldsOf(doc)
		this.state = {
			doc,
			draft: this.base,
			phase: 'idle',
			pending: false,
			error: '',
			kept: '',
		}
	}

	get id() {
		return this.state.doc.id
	}

	// The id the page has or will get
	get pageId() {
		return this.id || this.newPage.id
	}

	get detached() {
		return !this.attached
	}

	// Stays true while a failed save is being retried
	get troubled() {
		const { phase, pending, invalid } = this.state
		return (
			phase === 'conflict' ||
			phase === 'failed' ||
			(pending && (this.failures > 0 || !!invalid))
		)
	}

	// In a conflict, or with a lookup still owed, the doc is behind the server's
	// and says nothing of where the page is
	private current(phase: Phase) {
		return phase === 'idle' && !this.looking
	}

	// Forgets refused values that are gone from the collection, and returns the
	// draft without them
	private letGo(doc: Doc, draft: Fields): Fields {
		const gone = goneValues(doc, this.refused)
		if (!gone.length) return draft
		const drop = (fields: Fields) => ({
			...fields,
			properties: without(fields.properties, gone),
		})
		this.base = drop(this.base)
		this.saved = drop(this.saved)
		const properties = without(this.refused.properties ?? {}, gone)
		this.refused = { ...this.refused, properties }
		if (isEmpty(properties)) delete this.refused.properties
		return drop(draft)
	}

	private set(part: Change) {
		const next = {
			...this.state,
			...part,
			...(part.phase && part.phase !== 'conflict' && { theirs: undefined }),
		} as State
		const arrived =
			next.unmoved &&
			this.wanted &&
			this.current(next.phase) &&
			at(next.doc, this.wanted)
		if (arrived) next.unmoved = undefined
		next.draft = this.letGo(next.doc, next.draft)
		const all = changes(this.saved, next.draft)
		const { held } = withhold(all, this.refused)
		// Nothing is made of a new page without a title or text
		next.pending = next.doc.id
			? !isEmpty(all) || this.unanswered.length > 0
			: hasContent(all) || this.unsure
		next.invalid = isEmpty(held)
			? undefined
			: { message: this.reason, properties: !!held.properties }
		this.state = next
		this.rev++
		this.store.emit()
		if (arrived) this.store.changed()
	}

	attach = () => {
		this.attached++
		this.store.add(this)
		this.store.emit()
		return () => {
			this.attached--
			// A remount straight after is not leaving
			queueMicrotask(() => {
				if (this.attached) return
				// It has been seen
				if (this.state.unmoved) this.set({ unmoved: undefined })
				this.compose(false)
				this.store.emit()
				if (this.stale) this.store.changed()
				this.stale = false
				void this.flush().then(this.discard)
			})
		}
	}

	private discard = () => {
		const { pending, kept, phase } = this.state
		if (this.attached || this.inflight || this.waiting) return
		if (pending || kept || this.state.unmoved) return
		if (phase !== 'conflict') this.store.remove(this)
	}

	edit(part: Partial<Fields>) {
		const failed = this.state.phase === 'failed'
		// Which one was at fault may be a guess, so all get another go
		if (part.properties) delete this.refused.properties
		this.set({
			draft: { ...this.state.draft, ...part },
			...(failed && { phase: 'idle', error: '' }),
		})
		// A retry or a conflict decides when the next save happens
		if (this.state.phase !== 'conflict' && this.state.phase !== 'retrying') {
			this.schedule()
		}
	}

	revertTitle() {
		if (this.state.draft.title.trim()) return
		// The newest title that was saved or is on its way
		const titled = [
			this.saved,
			...this.unanswered.map((sent) => sent.patch),
			this.sending,
			...this.extras.map((sent) => sent.patch),
		].findLast((fields) => fields?.title?.trim())
		if (titled) this.edit({ title: titled.title })
	}

	// Nothing from elsewhere touches the text while an input method composes it
	compose(on: boolean) {
		if (on) {
			this.composing ??= new Promise((resolve) => (this.composed = resolve))
			return
		}
		this.composed?.()
		this.composing = this.composed = undefined
		const missed = this.missed
		this.missed = undefined
		if (missed) this.receive(missed)
	}

	private sendable() {
		return withhold(changes(this.saved, this.state.draft), this.refused).send
	}

	// Everything on the page, changed or not
	private draftPatch() {
		const { title, body, tags, properties } = this.state.draft
		return withhold(
			{
				...(title.trim() && { title }),
				body,
				tags,
				...(Object.keys(properties).length && { properties }),
			},
			this.refused,
		).send
	}

	private due() {
		if (this.halted) return false
		if (!this.id) {
			return (
				!!this.state.doc.project && (this.unsure || hasContent(this.sendable()))
			)
		}
		return (
			this.state.phase !== 'conflict' &&
			(this.looking || this.unanswered.length > 0 || !isEmpty(this.sendable()))
		)
	}

	// All that is unanswered could still arrive, and change the page then
	private overdue() {
		const { version } = this.state.doc
		return (
			!this.looking &&
			this.unanswered.length > 0 &&
			this.unanswered.every((sent) => sent.version > version)
		)
	}

	private schedule() {
		clearTimeout(this.timer)
		if (this.inflight) return
		if (!this.due()) {
			this.dirtySince = 0
			return
		}
		this.dirtySince ||= Date.now()
		const left = this.dirtySince + MAX_WAIT - Date.now()
		this.timer = setTimeout(
			() => void this.send(),
			Math.max(0, Math.min(DEBOUNCE, left)),
		)
	}

	private send(): Promise<void> {
		if (this.inflight) return this.inflight
		clearTimeout(this.timer)
		if (!this.due()) {
			if (this.state.phase === 'retrying') this.set({ phase: 'idle' })
			return Promise.resolve()
		}
		return this.run(this.drain())
	}

	// One write at a time
	private run(work: Promise<void>) {
		this.inflight = work.then(async () => {
			while (this.extras.length) await this.absorb()
			this.inflight = undefined
			if (this.state.phase === 'idle') this.schedule()
			if (!this.attached) this.discard()
		})
		return this.inflight
	}

	private async drain() {
		// The first request starts without an await, so it goes out on pagehide
		let more = true
		while (more) {
			more = await this.request()
			// Sent beside a request that was not a save
			if (this.extras.length) await this.absorb()
			more &&= this.due()
		}
	}

	// Resolves to true when the next request has to follow at once
	private async request(): Promise<boolean> {
		if (!this.id) return this.create()
		let patch = this.sendable()
		if (isEmpty(patch)) {
			// Only a save that may have landed is left to look up
			if (!this.overdue()) return this.reconcile()
			// Nothing changes, but a save still on its way is refused after it
			patch = { body: this.saved.body }
		}
		const version = this.state.doc.version
		this.dirtySince = 0
		this.sending = patch
		this.token = newId(TOKEN_LENGTH)
		this.outgoing++
		this.set({ phase: 'saving', error: '' })
		let doc: Doc
		try {
			doc = await this.store.backend.patch(
				this.id,
				{ base_version: version, write_id: this.token, ...patch },
				this.user,
			)
		} catch (thrown) {
			this.sending = undefined
			const sent = { patch, version: version + 1, token: this.token }
			if (!refusal(thrown)) this.doubt(sent)
			await this.absorb()
			return this.refuse(thrown, patch)
		}
		const { landed, open } = await this.settle()
		this.sending = undefined
		this.failures = 0
		this.unanswered = open
		let wrote = patch
		let expected = version + 1
		if (landed) {
			wrote = landed.patch
			expected = landed.version
			if (landed.doc.version > doc.version) doc = landed.doc
		}
		this.saved = applyPatch(this.saved, wrote)
		this.announce(wrote)
		// Someone wrote between our write and the server reading it back
		if (doc.version > expected) {
			this.base = applyPatch(this.base, stored(wrote))
			return this.rebase(doc)
		}
		this.base = fieldsOf(doc)
		this.set({ doc, phase: 'idle' })
		// What was typed meanwhile waits for its own pause
		return false
	}

	private newBody(patch: Patch): New {
		const { project, folderId, collection } = this.state.doc
		return {
			...this.newPage,
			project,
			...(collection
				? { collection: collection.id }
				: { folder: folderId ?? '' }),
			title: patch.title?.trim() || 'Untitled',
			body: patch.body ?? '',
			tags: patch.tags ?? [],
			properties: patch.properties ?? {},
		}
	}

	private async create(): Promise<boolean> {
		const patch = this.draftPatch()
		// Emptied after a send without an answer: only look whether it arrived
		const look = !hasContent(patch)
		const body = look ? undefined : this.newBody(patch)
		this.dirtySince = 0
		this.asking = body && JSON.stringify(body)
		if (this.asking) {
			this.sending = patch
			this.unsure = true
			this.rememberCreate(this.asking)
			this.outgoing++
		}
		this.set({ phase: 'saving', error: '' })
		const { backend } = this.store
		let doc: Doc
		let original: Fields
		try {
			// Without an await before it, so it goes out on pagehide
			doc = body
				? await backend.create(body, this.user)
				: await backend.get(this.newPage.id)
			// The first version is never thinned out
			original = fieldsOf(
				doc.version === 1 ? doc : await backend.revision(doc.id, 1),
			)
		} catch (thrown) {
			await this.absorb()
			this.sending = undefined
			const status = refusal(thrown)
			// A create sent on a hide may arrive after this answer
			if (status && this.resends.length) {
				await Promise.allSettled(this.resends.splice(0))
				return this.retry()
			}
			if (look && status === 404) {
				if (this.early-- > 0) return this.retry()
				this.forget()
				this.failures = 0
				this.set({ phase: 'idle' })
				return false
			}
			this.asking = undefined
			// A conflict is the collection changing at that moment
			if (!status || (thrown as ApiError).code === 'conflict') {
				return this.retry()
			}
			// The server answers with an existing page before it refuses
			this.forget()
			const text = message(thrown)
			const blame = INVALID.includes(status) ? blamed(text, patch) : {}
			if (!isEmpty(blame)) {
				this.refused = joinPatches(this.refused, blame)
				this.reason = text
				this.set({ phase: 'idle' })
				return this.due()
			}
			this.refused = {}
			this.set({ phase: 'failed', error: text })
			return false
		}
		await this.absorb()
		this.sending = this.asking = undefined
		return this.created(doc, original)
	}

	// There is no page, so nothing sent for one can have landed
	private forget() {
		this.unsure = false
		this.creates = []
		this.unanswered = []
	}

	// Only whether any differs from the one now sent is asked, so two will do
	private rememberCreate(create: string) {
		// What was sent on an earlier create may arrive before this one makes the
		// page, so does not stand in for a save on top of it
		for (const sent of this.extras) {
			if (sent.after === this.newPage.write_id) sent.early = true
		}
		if (this.creates.length < 2 && !this.creates.includes(create)) {
			this.creates.push(create)
		}
	}

	// Offline every retry adds one, and every hide one on top of each. Past DOUBTS
	// the ones saying the same go, then the middle ones: what landed unrecognised
	// is taken for another's change
	private doubt(...writes: Write[]) {
		this.unanswered.push(...writes)
		if (this.unanswered.length <= DOUBTS) return
		const said = new Map(
			this.unanswered.map((sent) => [
				JSON.stringify([sent.version, sent.patch]),
				sent,
			]),
		)
		if (said.size < this.unanswered.length) {
			this.unanswered = this.unanswered.filter((sent) =>
				[...said.values()].includes(sent),
			)
		}
		const over = this.unanswered.length - DOUBTS
		if (over > 0) this.unanswered.splice(DOUBTS / 2, over)
	}

	// `original` is what the create that got through sent
	private async created(doc: Doc, original: Fields): Promise<false> {
		// Where it should be, which may have changed since it was sent
		const { project, folderId, collection } = this.state.doc
		const { draft } = this.state
		this.unsure = false
		this.failures = 0
		this.unnamed = original.title === 'Untitled'
		this.base = original
		this.saved = {
			...original,
			title: this.unnamed
				? ''
				: draft.title.trim() === original.title
					? draft.title
					: original.title,
		}
		this.store.born.set(this.key, doc.id)
		this.set({
			doc: { ...doc, version: 1 },
			draft: {
				...draft,
				properties: { ...original.properties, ...draft.properties },
			},
			phase: 'idle',
		})
		this.store.changed()
		const elsewhere = project !== doc.project || folderId !== doc.folderId
		// Queued behind this create, so a later choice takes its place
		if (!collection && elsewhere) void this.moveTo({ project, folderId })
		// Written to since, by a save sent beside the create or someone else
		if (doc.version > 1 || this.unanswered.length) await this.reconcile()
		else this.set({ doc })
		return false
	}

	private async relocate(place: Place) {
		const { project, folderId } = place
		const there = () =>
			this.current(this.state.phase) && at(this.state.doc, place)
		this.wanted = undefined
		// A later choice stays to be made
		const settled = () => {
			if (this.place === place) this.place = undefined
		}
		// Twice: the first may find the page changed, or moved after all
		for (let attempt = 1; ; attempt++) {
			try {
				const doc = await this.store.backend.move(
					this.id,
					{
						base_version: this.state.doc.version,
						project,
						folder: folderId ?? '',
					},
					this.user,
				)
				this.base = fieldsOf(doc)
				settled()
				this.set({ doc, unmoved: undefined })
				break
			} catch (thrown) {
				await this.reconcile()
				if (there()) {
					settled()
					this.set({ unmoved: undefined })
					break
				}
				if (attempt > 1 || this.state.phase !== 'idle') {
					settled()
					this.wanted = place
					this.set({ unmoved: message(thrown) })
					return
				}
			}
		}
		this.store.changed()
	}

	// Before the page exists this only decides where it will be made
	async moveTo(place: Place) {
		if (!this.id) {
			const failed = this.state.phase === 'failed'
			this.set({
				doc: { ...this.state.doc, ...place },
				...(failed && { phase: 'idle', error: '' }),
			})
			if (this.state.phase !== 'retrying') this.schedule()
			return
		}
		this.waiting++
		this.place = place
		this.set({})
		try {
			await this.carryOut(place, ++this.moves)
		} finally {
			this.waiting--
		}
		if (!this.attached) this.discard()
	}

	private async carryOut(place: Place, turn: number) {
		const saved = await this.flush()
		while (this.inflight) await this.inflight
		// A later choice has taken its place
		if (turn !== this.moves) return
		if (!saved) {
			this.wanted = this.place = undefined
			this.set({ unmoved: 'Your changes are not saved yet.' })
			return
		}
		await this.run(this.relocate(place))
	}

	// The collection of a new row, once it is known
	describe(collection: NonNullable<Doc['collection']>) {
		if (this.id || same(collection, this.state.doc.collection)) return
		this.set({ doc: { ...this.state.doc, collection } })
	}

	private announce(wrote: Patch) {
		if (wrote.title !== undefined) this.unnamed = false
		this.stale ||= wrote.body !== undefined
		const meta =
			wrote.title !== undefined ||
			wrote.tags !== undefined ||
			wrote.properties !== undefined
		if (meta || !this.attached) {
			this.stale = false
			this.store.changed()
		}
	}

	private refuse(thrown: unknown, patch: Patch) {
		if (thrown instanceof ApiError && thrown.code === 'conflict') {
			return this.reconcile()
		}
		const status = refusal(thrown)
		if (!status) return this.retry()
		const text = message(thrown)
		const blame = INVALID.includes(status) ? blamed(text, patch) : {}
		if (!isEmpty(blame)) {
			// Saves the rest; the refused values wait to be changed
			this.refused = joinPatches(this.refused, blame)
			this.reason = text
			this.set({ phase: 'idle' })
			return blame.properties ? this.reconcile() : this.due()
		}
		this.refused = {}
		this.set({ phase: 'failed', error: text })
		return false
	}

	private retry() {
		this.set({ phase: 'retrying' })
		const delay = Math.min(RETRY_MAX, RETRY * 2 ** this.failures++)
		this.timer = setTimeout(() => void this.resume(), delay)
		return false
	}

	// A save sent beside the failed request may still be awaited
	private async resume() {
		while (this.inflight) await this.inflight
		await this.send()
	}

	// Saves for a later version than this one may still arrive
	private unsettle(theirs: Doc) {
		this.unanswered = this.unanswered.filter(
			(sent) => sent.version > theirs.version,
		)
	}

	// What of the unanswered saves got through after all, and whether a version
	// one of them would have made is no longer there
	private async landed(theirs: Doc) {
		let thinned = false
		const fieldsAt = async (version: number) => {
			if (version === theirs.version) return fieldsOf(theirs)
			try {
				return fieldsOf(await this.store.backend.revision(this.id, version))
			} catch (thrown) {
				if (!(thrown instanceof ApiError && thrown.status === 404)) throw thrown
			}
		}
		const versions = new Set(this.unanswered.map((sent) => sent.version))
		let found: Patch | undefined
		for (const version of [...versions].sort((a, b) => a - b)) {
			if (version > theirs.version) break
			// The server thins out a save that the next one follows
			let fields = await fieldsAt(version)
			if (!fields) {
				thinned = true
				if (version < theirs.version) fields = await fieldsAt(version + 1)
			}
			if (!fields) continue
			// Several may match, as a retry can be part of an earlier save
			for (const sent of this.unanswered) {
				if (sent.version === version && holds(fields, stored(sent.patch))) {
					found = joinPatches(found ?? {}, sent.patch)
				}
			}
		}
		return { sent: found, thinned }
	}

	// Another version may exist: find out, and merge with it or stop
	private async reconcile(): Promise<boolean> {
		let theirs: Doc
		let source: string | undefined
		let sent: Patch | undefined
		let thinned: boolean
		try {
			theirs = await this.store.backend.get(this.id)
			// Our own saves sent beside this may be in it, or newer than it
			while (this.extras.length) {
				await this.absorb()
				theirs = await this.store.backend.get(this.id)
			}
			source = await this.store.backend.source(this.id).catch(() => undefined)
			;({ sent, thinned } = await this.landed(theirs))
		} catch (thrown) {
			if (thrown instanceof ApiError && thrown.status === 404) {
				this.looking = false
				this.unanswered = []
				this.set({ phase: 'failed', error: message(thrown) })
				return false
			}
			this.looking = true
			return this.retry()
		}
		// Before forgetting what was sent, which a closing page still needs
		while (this.composing) await this.composing
		this.looking = false
		this.unsettle(theirs)
		this.failures = 0
		// A save thinned out since may have landed, and what differs here have
		// been undone elsewhere. An open tab merges, as it saw the save fail
		if (
			this.carried &&
			thinned &&
			!sent &&
			!isEmpty(changes(fieldsOf(theirs), this.state.draft))
		) {
			this.set({ phase: 'conflict', theirs })
			return false
		}
		if (sent) {
			this.base = applyPatch(this.base, stored(sent))
			this.saved = applyPatch(this.saved, sent)
			this.announce(sent)
		}
		return this.rebase(theirs, source)
	}

	private merge(theirs: Doc) {
		return mergeFields(
			this.base,
			this.saved,
			this.state.draft,
			fieldsOf(theirs),
		)
	}

	// Takes note of a title given elsewhere to a page that never had one here.
	// True when the empty field must show it rather than hide it.
	private takeName(theirs: Doc) {
		const given = this.unnamed && theirs.title !== this.base.title
		if (given) this.unnamed = false
		return given && !this.state.draft.title.trim()
	}

	private renamed(theirs: Doc) {
		return theirs.title !== this.base.title
	}

	// `theirs` becomes what the draft is a change to
	private adopt(theirs: Doc) {
		const remote = fieldsOf(theirs)
		const untouched = remote.title === this.base.title
		this.saved = {
			...remote,
			title: untouched ? this.saved.title : remote.title,
		}
		this.base = remote
	}

	private async rebase(theirs: Doc, source?: string): Promise<boolean> {
		while (this.composing) await this.composing
		// A removed field is not a change to stop at
		this.state = {
			...this.state,
			draft: this.letGo(theirs, this.state.draft),
		}
		const { fields, clean } = this.merge(theirs)
		if (!clean) {
			this.set({ phase: 'conflict', theirs })
			return false
		}
		const news = !same(fieldsOf(theirs), this.base)
		const show = this.takeName(theirs)
		if (show) fields.title = theirs.title
		this.adopt(theirs)
		this.set({
			doc: theirs,
			draft: fields,
			phase: 'idle',
			...(news && {
				merged: { by: source === 'mcp' ? 'agent' : 'person' },
			}),
		})
		return true
	}

	// Saves everything now. false when something is left that can't be saved.
	flush = async (): Promise<boolean> => {
		if (this.inflight) await this.inflight
		while (this.due()) {
			await this.send()
			const { phase } = this.state
			if (phase === 'retrying' || phase === 'failed') return false
		}
		return !this.state.pending && this.state.phase !== 'conflict'
	}

	// What a reload needs to carry on, if there is anything to carry
	snapshot(): Held | undefined {
		const { doc, draft, pending, phase, kept, error, theirs, unmoved } =
			this.state
		const writes = this.extras.filter((sent) => sent.failed !== 'refused')
		const unanswered: Write[] = [
			...this.unanswered,
			...(this.id && this.sending
				? [{ patch: this.sending, version: doc.version + 1, token: this.token }]
				: []),
			...writes.map(({ patch, version, token }) => ({ patch, version, token })),
		]
		const conflict = phase === 'conflict'
		if (!pending && !kept && !conflict && !unanswered.length && !this.place) {
			return undefined
		}
		return {
			key: this.key,
			user: this.user,
			doc,
			draft,
			base: this.base,
			saved: this.saved,
			refused: this.refused,
			reason: this.reason,
			kept,
			error: phase === 'failed' ? error : '',
			theirs,
			unmoved,
			place: this.place,
			newPage: this.newPage,
			unnamed: this.unnamed,
			unsure: this.unsure,
			creates: this.creates,
			looking: this.looking,
			unanswered,
		}
	}

	// Carries on where `held` was. Only for a session with nothing of its own
	restore(held: Held) {
		this.user = held.user
		this.base = held.base
		this.saved = held.saved
		this.refused = held.refused
		this.reason = held.reason
		// A fresh token, so that what the closed tab sent on top of its own create
		// can't overwrite one of ours
		this.newPage = held.creates.length
			? { id: held.newPage.id, write_id: newId(TOKEN_LENGTH) }
			: held.newPage
		this.unnamed = held.unnamed
		this.unsure = held.unsure
		this.creates = [...held.creates]
		this.early = held.creates.length ? 4 : 0
		// To see what the collection has by now
		this.looking = held.looking || !!held.refused.properties
		this.carried = true
		this.unanswered = [...held.unanswered]
		this.state = {
			doc: held.doc,
			draft: held.draft,
			...(held.theirs
				? { phase: 'conflict', theirs: held.theirs }
				: { phase: held.error ? 'failed' : 'idle' }),
			pending: false,
			error: held.error,
			kept: held.kept,
			unmoved: held.unmoved,
		}
		this.set({})
		if (held.place) void this.moveTo(held.place)
		else if (this.state.phase === 'idle') this.schedule()
	}

	// Sends nothing more
	halt() {
		this.halted = true
		clearTimeout(this.timer)
	}

	// The page is being hidden or closed
	leave() {
		if (this.state.phase === 'conflict' || this.halted) return
		if (!this.id) {
			this.leaveUnmade()
			return
		}
		if (!this.inflight) void this.flush()
		this.sendBeside()
	}

	// The create goes too, as the page may not be there yet, and the rest on top
	private leaveUnmade() {
		if (!this.state.doc.project) return
		if (!this.inflight) void this.flush()
		const patch = this.draftPatch()
		const body = this.newBody(patch)
		const sent = JSON.stringify(body)
		if (hasContent(patch) && sent !== this.asking) {
			this.asking = sent
			this.unsure = true
			this.rememberCreate(sent)
			this.outgoing++
			this.store.emit()
			const resend = this.store.backend.create(body, this.user).catch(() => {
				// So that the next hide sends it again
				if (this.asking === sent) this.asking = undefined
			})
			this.resends.push(resend)
		}
		// A create with other text may have been the one to make it
		if (this.creates.some((other) => other !== sent)) this.sendBeside()
	}

	// Saves what was typed since on top of every write that may be the latest,
	// without waiting to hear which that is
	private sendBeside() {
		const { version } = this.state.doc
		const made = !!this.id
		// Which create made an unmade page, and so what is on it, is unknown
		const first = { patch: {}, version: 1, token: this.newPage.write_id }
		const running = this.sending
			? { patch: this.sending, version: version + 1, token: this.token }
			: { patch: {}, version, token: undefined }
		const writes = [
			made ? running : first,
			...this.unanswered,
			...this.extras.filter((sent) => sent.failed !== 'refused'),
		]
		// A save that failed covers nothing, nor one sent on an older version
		const covered = this.extras
			.filter((sent) => !sent.failed && !sent.early)
			.map((sent) => `${sent.version - 1} ${sent.after}`)
		for (const write of writes) {
			if (write.version < version) continue
			if (covered.includes(`${write.version} ${write.token}`)) continue
			const patch =
				write === first
					? this.draftPatch()
					: withhold(
							changes(applyPatch(this.saved, write.patch), this.state.draft),
							this.refused,
						).send
			if (!isEmpty(patch)) this.sendExtra(write, patch)
		}
	}

	private sendExtra(
		on: { patch: Patch; version: number; token?: string },
		patch: Patch,
	) {
		const token = newId(TOKEN_LENGTH)
		const write = {
			patch: joinPatches(on.patch, patch),
			version: on.version + 1,
			token,
		}
		// Known to the device before it leaves
		this.outgoing++
		const sent: Extra = {
			...write,
			after: on.token,
			done: new Promise(() => {}),
		}
		this.extras.push(sent)
		this.store.emit()
		sent.done = this.store.backend.patch(
			this.pageId,
			{
				base_version: on.version,
				...(on.token && { after_write_id: on.token }),
				write_id: token,
				...patch,
			},
			this.user,
		)
		sent.done.catch((thrown: unknown) => {
			sent.failed = refusal(thrown) ? 'refused' : 'unanswered'
		})
	}

	// A later one can only have landed if the one it follows did
	private async settle(): Promise<Outcome> {
		let landed: Outcome['landed']
		const open: Write[] = []
		// More may be sent while waiting
		for (let i = 0; i < this.extras.length; i++) {
			const { done, after, failed, early, ...sent } = this.extras[i] as Extra
			try {
				landed = { ...sent, doc: await done }
				open.length = 0
			} catch (thrown) {
				if (!refusal(thrown)) open.push(sent)
			}
		}
		this.extras = []
		return { landed, open }
	}

	// Leaves it to the next lookup to see what they did
	private async absorb() {
		const { landed, open } = await this.settle()
		const may = landed ? [landed, ...open] : open
		if (!may.length) return
		this.doubt(...may)
		this.set({})
	}

	// A copy fetched from the server. Ignored while saving, in conflict, with
	// unsaved edits, or when older than ours
	receive(doc: Doc) {
		const { state } = this
		if (this.composing) {
			this.missed = doc
			return
		}
		// A refused value may be for a field removed since
		if (
			state.invalid?.properties &&
			doc.collection &&
			doc.version >= state.doc.version
		) {
			this.set({ doc: { ...state.doc, collection: doc.collection } })
			this.schedule()
			return
		}
		if (this.inflight || state.phase === 'conflict' || state.pending) return
		if (doc.version < state.doc.version) return
		const fieldsChanged = !same(
			doc.collection?.fields,
			state.doc.collection?.fields,
		)
		if (doc.version === state.doc.version && !fieldsChanged) {
			if (!same(doc, state.doc)) this.set({ doc })
			return
		}
		const show = this.takeName(doc)
		const blank = !show && !state.draft.title.trim()
		if (blank && emptied(this.saved, state.draft) && this.renamed(doc)) {
			this.set({ phase: 'conflict', theirs: doc })
			return
		}
		this.base = this.saved = fieldsOf(doc)
		this.set({
			doc,
			draft: blank ? { ...this.base, title: state.draft.title } : this.base,
			phase: 'idle',
			error: '',
		})
	}

	// After restoring an old version, which other views show too
	restored(doc: Doc) {
		this.receive(doc)
		this.store.changed()
	}

	keepMine() {
		if (this.state.phase !== 'conflict') return
		const { theirs } = this.state
		const { fields } = this.merge(theirs)
		this.adopt(theirs)
		this.set({ doc: theirs, draft: fields, phase: 'idle' })
		void this.send()
	}

	takeTheirs(mine: string) {
		if (this.state.phase !== 'conflict') return
		const { theirs, kept } = this.state
		this.base = this.saved = fieldsOf(theirs)
		this.refused = {}
		this.unsettle(theirs)
		this.set({
			doc: theirs,
			draft: this.base,
			phase: 'idle',
			kept: kept ? `${kept}\n\n---\n\n${mine}` : mine,
		})
		this.schedule()
		this.store.changed()
	}

	// Typed by someone else, who is not here to save it
	heldFrom(user: string | undefined) {
		const { pending, kept, phase } = this.state
		return (
			!!user &&
			!!this.user &&
			this.user !== user &&
			(pending || !!kept || phase === 'conflict')
		)
	}

	// Everything not saved goes, and the session is the present user's
	async abandon() {
		while (this.inflight) await this.inflight
		clearTimeout(this.timer)
		this.forget()
		this.extras = []
		this.refused = {}
		this.looking = false
		this.failures = 0
		this.user = this.store.user()
		this.base = this.saved = fieldsOf(this.state.doc)
		this.set({
			draft: this.base,
			phase: 'idle',
			error: '',
			kept: '',
			unmoved: undefined,
		})
		// A page never made has nothing left to show
		if (!this.id) this.store.remove(this)
		else if (!this.attached) this.discard()
		this.store.changed()
	}

	discardKept() {
		this.set({ kept: '' })
		if (!this.attached) this.discard()
	}

	retryNow = () => {
		if (this.state.phase !== 'retrying') return
		this.failures = 0
		void this.send()
	}
}

// What to say about pages that are no longer open
export const leftBehind = (store: Store, user?: string) =>
	store
		.all()
		.filter(
			(session) =>
				session.detached &&
				!session.heldFrom(user) &&
				// Waiting to be sent is no trouble once the device holds it
				((session.troubled &&
					// Only waiting to be sent, and stored
					!(
						session.onDevice &&
						session.state.phase !== 'conflict' &&
						session.state.phase !== 'failed' &&
						!session.state.invalid
					)) ||
					!!session.state.kept ||
					!!session.state.unmoved),
		)
		.map((session) => {
			const { id, key, troubled, state } = session
			const { doc } = state
			const title = titleOf(session)
			return {
				id,
				// A page not made yet is found by its key
				...(!id && { unmade: { key, doc } }),
				text: troubled
					? state.phase === 'conflict'
						? `“${title}” was changed elsewhere, so your text is not saved.`
						: `“${title}” is not saved yet.`
					: state.unmoved
						? `“${title}” was not moved: ${state.unmoved}`
						: `Your text from “${title}” was set aside after a conflict.`,
			}
		})

const isUnsaved = ({ state }: Session) =>
	state.pending || !!state.kept || state.phase === 'conflict'

export class Store {
	private sessions = new Map<string, Session>()
	// Ids of the pages made here, by the key they had before
	readonly born = new Map<string, string>()
	private listeners = new Set<() => void>()
	revision = 0

	constructor(
		readonly backend: Backend,
		// Something other views show has changed
		readonly changed: () => void = () => {},
		// Who is signed in
		readonly user: () => string | undefined = () => undefined,
	) {}

	get = (id: string) =>
		this.sessions.get(id) ??
		this.all().find((s) => !!id && (s.id === id || s.pageId === id))

	// A session of before a reload
	revive(held: Held) {
		const session = new Session(held.doc, this, held.key)
		this.sessions.set(held.key, session)
		session.restore(held)
		return session
	}

	// A new page; asking again for the same one gives the same session
	draft(key: string, doc: () => Doc) {
		let session = this.sessions.get(key)
		if (!session) {
			session = new Session(doc(), this, key)
			this.sessions.set(key, session)
		}
		return session
	}

	open(doc: Doc) {
		let session = this.get(doc.id)
		if (!session) {
			session = new Session(doc, this)
			this.sessions.set(doc.id, session)
		}
		return session
	}

	add(session: Session) {
		this.sessions.set(session.key, session)
	}

	remove(session: Session) {
		if (this.sessions.get(session.key) === session) {
			this.sessions.delete(session.key)
			this.emit()
		}
	}

	all = () => [...this.sessions.values()]

	// Something is not on the server
	unsaved = () => this.all().some(isUnsaved)

	// Closing the tab now would lose something
	atRisk = () => this.all().some((s) => isUnsaved(s) && !s.onDevice)

	subscribe = (listener: () => void) => {
		this.listeners.add(listener)
		return () => {
			this.listeners.delete(listener)
		}
	}

	emit() {
		this.revision++
		for (const listener of this.listeners) listener()
	}
}
