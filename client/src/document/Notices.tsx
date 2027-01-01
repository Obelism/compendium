import { useEffect, useState, useSyncExternalStore } from 'react'
import { openNew } from '../draft'
import { UpdateNotice } from '../pwa/UpdateNotice'
import { Link } from '../router'
import { useMe } from '../local'
import { SignedOut, useSignedOut } from '../session'
import { drafts, saves } from './saves'
import { leftBehind, titleOf, type Session, type State } from './store'

// One notice at a time: unsaved text, then signed out, then a new version
export function SaveNotices() {
	useSyncExternalStore(saves.subscribe, () => saves.revision)
	const user = useMe()?.user
	const out = useSignedOut()
	const others = saves.all().find((session) => session.heldFrom(user))
	const left = leftBehind(saves, user)[0]
	const [read, setRead] = useState(false)
	let notice = out ? <SignedOut /> : <UpdateNotice />
	if (others) notice = <OthersText key={others.key} session={others} />
	else if (left) notice = <LeftBehind {...left} />
	else if (!out && !read && drafts.othersKept()) {
		notice = (
			<div className="toast" role="status">
				<span>
					Someone else’s unsent text is kept on this device for when they sign
					in again.
				</span>
				<button type="button" onClick={() => setRead(true)}>
					OK
				</button>
			</div>
		)
	}
	return <div className="toasts unsaved">{notice}</div>
}

// A save that failed, on a page that was left
function LeftBehind({
	id,
	unmade,
	text,
}: ReturnType<typeof leftBehind>[number]) {
	return (
		<div className="toast" role="alert">
			<span>{text}</span>
			{unmade ? (
				<a
					href="/new"
					onClick={(event) => {
						event.preventDefault()
						openNew(
							{ ...unmade.doc, collectionId: unmade.doc.collection?.id },
							unmade.key,
						)
					}}
				>
					Back to the page
				</a>
			) : (
				<Link href={`/d/${id}`}>Back to the page</Link>
			)}
		</div>
	)
}

// Text typed by someone else than is signed in now: theirs to copy, or to drop
function OthersText({ session }: { session: Session }) {
	const [copied, setCopied] = useState('')
	const { draft, kept } = session.state
	const title = titleOf(session)
	const copy = () =>
		navigator.clipboard
			.writeText([title, draft.body, kept].filter(Boolean).join('\n\n'))
			.then(
				() => setCopied('Copied'),
				() => setCopied('Could not copy. Select the text on the page.'),
			)
	return (
		<div className="toast" role="alert">
			<span>
				“{title}” has text typed by {session.user}. Someone else is signed in,
				so it is not saved. {copied}
			</span>
			<button type="button" onClick={() => void copy()}>
				Copy text
			</button>
			<button
				type="button"
				onClick={() => {
					if (confirm(`Discard the unsaved text of “${title}”?`)) {
						void session.abandon()
					}
				}}
			>
				Discard
			</button>
		</div>
	)
}

export function MergedNote({ merged }: { merged: State['merged'] }) {
	const [gone, setGone] = useState<State['merged']>()
	useEffect(() => {
		const timer = setTimeout(() => setGone(merged), 6000)
		return () => clearTimeout(timer)
	}, [merged])
	return (
		merged &&
		merged !== gone && (
			<div className="toast">
				Updated with changes from{' '}
				{merged.by === 'agent' ? 'an agent' : 'another person'}
			</div>
		)
	)
}
