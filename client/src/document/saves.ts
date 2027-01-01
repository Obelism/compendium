import { api, ApiError, watchSignedOut, isSignedOut, type Doc } from '../api'
import { holds, local, missed, refresh } from '../local'
import { publish } from '../local/unsent'
import { keepDrafts } from './drafts'
import { browserKeeping } from './drafts-db'
import { Store } from './store'

// So that lists and titles show the write at once
const put = (doc: Doc) => {
	local.put(doc)
	return doc
}

// Browsers refuse a keepalive body once those in flight pass 64 KiB together
const KEEPALIVE_MAX = 60_000
let held = 0
// So that it also arrives when the page is going away
const write = async (
	path: string,
	method: string,
	body: unknown,
	user?: string,
) => {
	const size = new TextEncoder().encode(JSON.stringify(body)).length
	const keepalive = held + size < KEEPALIVE_MAX
	if (keepalive) held += size
	try {
		return put(await api<Doc>(path, method, body, { keepalive, user }))
	} catch (thrown) {
		// Find out who, and show their copy
		if (thrown instanceof ApiError && thrown.code === 'other_user') {
			void local.sync()
		}
		throw thrown
	} finally {
		if (keepalive) held -= size
	}
}

export const saves = new Store(
	{
		get: (id) => api<Doc>(`/documents/${id}`),
		patch: (id, body, user) =>
			write(`/documents/${id}`, 'PATCH', { ...body, autosave: true }, user),
		create: (body, user) => write('/documents', 'POST', body, user),
		move: (id, body, user) =>
			write(`/documents/${id}/move`, 'POST', body, user),
		revision: (id, version) =>
			api<Doc>(`/documents/${id}/revisions/${version}`),
		source: async (id) => {
			const { revisions } = await api<{ revisions: { source: string }[] }>(
				`/documents/${id}/revisions?limit=1`,
			)
			return revisions[0]?.source
		},
	},
	() => void refresh(),
	() => local.state.owner?.user,
)

const { vault, tabs } = browserKeeping()
export const drafts = keepDrafts(saves, vault, tabs, {
	blocked: () => missed() || local.state.gone,
	publish,
})

// Signed out, here or in another tab, or signed in as someone else
let owner: string | undefined
let gone = false
local.subscribe(() => {
	const { state } = local
	if (state.gone) void drafts.forget(owner)
	else if (gone) void drafts.flush()
	gone = state.gone
	const next = state.owner?.user ?? (gone ? undefined : owner)
	if (next === owner) return
	owner = next
	if (next) void drafts.ownerChanged()
})

// Other tabs ask before signing out, about what is only in this one
holds(() => saves.atRisk())

// Signed in again elsewhere
watchSignedOut(() => {
	if (isSignedOut()) return
	for (const session of saves.all()) session.retryNow()
})

let discarding = false
// Leaving was confirmed, so the browser need not ask again
export const discardUnsaved = () => {
	discarding = true
}
// Back again, so it asks again
addEventListener('pageshow', () => {
	discarding = false
})

const flush = () => {
	for (const session of saves.all()) void session.flush()
}
const leave = () => {
	// Stored first, which takes no network
	void drafts.flush()
	for (const session of saves.all()) session.leave()
}

addEventListener('blur', flush)
addEventListener('pagehide', leave)
document.addEventListener('visibilitychange', () => {
	if (document.visibilityState === 'hidden') leave()
})
addEventListener('online', () => {
	for (const session of saves.all()) session.retryNow()
	void drafts.restore()
})
// A tab that had text may have closed
addEventListener('focus', () => void drafts.restore())
setInterval(() => void drafts.restore(), 60_000)
addEventListener('beforeunload', (event) => {
	flush()
	void drafts.flush()
	// Only what the device does not hold is lost by leaving
	if (discarding || !saves.atRisk()) return
	event.preventDefault()
})
