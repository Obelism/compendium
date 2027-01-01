import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react'
import { enc, useData, type Doc } from '../api'
import { blankDoc } from '../draft'
import { local, useCopy } from '../local'
import { getDocument } from '../local/views'
import { navigate } from '../router'
import { saves } from './saves'
import type { Session } from './store'

// The page's document, with whatever is still waiting to be saved
// `key` is the id, or names a page that is not made yet
export function useDocument(key: string, id: string | undefined) {
	// The id a draft that was lost in a reload would have got
	const [made] = useState(() =>
		id || saves.get(key)
			? undefined
			: (history.state as { made?: string } | null)?.made,
	)
	const [session, setSession] = useState(
		() =>
			saves.get(key) ?? (id || made ? undefined : saves.draft(key, blankDoc)),
	)
	const docId = session ? session.id : id
	const copied = useCopy(
		(copy) => (docId ? getDocument(copy, docId) : undefined),
		`document ${docId}`,
	)
	// Made elsewhere since the last sync
	const { data: fetched, error } = useData<Doc>(
		docId && !copied ? `/documents/${enc(docId)}` : null,
	)
	useEffect(() => {
		if (fetched) void local.sync()
	}, [fetched])
	const data: Doc | undefined = copied ?? fetched

	const earlier = useData<Doc>(
		made && !session ? `/documents/${enc(made)}` : null,
	)
	useEffect(() => {
		if (!made || session) return
		const { copy } = local.state
		if (earlier.data || (copy && getDocument(copy, made))) {
			navigate(`/d/${made}`, true)
		} else if (earlier.error) setSession(saves.draft(key, blankDoc))
	}, [made, session, earlier.data, earlier.error, key])

	// Opened in an effect, so a discarded render leaves no session behind
	// Before paint, so that a page held here never shows as loading
	useLayoutEffect(() => {
		if (!session && data && data.id === id) setSession(saves.open(data))
	}, [data, id, session])

	useEffect(() => session?.attach(), [session])
	const state = useSyncExternalStore(saves.subscribe, () =>
		session?.halted ? undefined : session?.state,
	)
	// Set aside for its owner: what shows from here on is another's session
	if (session?.halted) {
		setSession(id ? undefined : saves.draft(key, blankDoc))
	}
	// Offered again once it can be taken, as it is ignored while saving
	const idle = !state?.pending && state?.phase !== 'conflict'
	useEffect(() => {
		if (data && idle) session?.receive(data)
	}, [data, session, idle])
	return session && state ? { session, state } : { error }
}

// Spread on an element around the text fields
export function useComposition(session: Session) {
	const ending = useRef<ReturnType<typeof setTimeout>>(undefined)
	const end = (delay: number) => {
		clearTimeout(ending.current)
		ending.current = setTimeout(() => session.compose(false), delay)
	}
	return {
		onCompositionStart: () => {
			clearTimeout(ending.current)
			session.compose(true)
		},
		// The editor takes a moment to apply what was composed
		onCompositionEnd: () => end(50),
		// No end event reaches a field that is gone
		onBlur: () => end(50),
	}
}
