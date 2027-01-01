// Signing in and out, and what shows before there is anything to show
import { useSyncExternalStore } from 'react'
import { isSignedOut, setSignedOut, watchSignedOut } from './api'
import { discardUnsaved, drafts, saves } from './document/saves'
import { askOthers, local, signOut, useLocal } from './local'
import { removeApp, standalone } from './pwa/app'
import { UpdateNotice } from './pwa/UpdateNotice'
import { usePath } from './router'
import { Notice } from './ui'

export function useSignedOut() {
	const refused = useSyncExternalStore(watchSignedOut, isSignedOut)
	return useLocal((state) => state.gone) || refused
}

export function SignInAgain({ label = 'Sign in again' }) {
	// So that a new address renders a new link
	usePath()
	// Installed, a new tab may be another browser with other cookies
	const inPlace = standalone()
	const path = location.pathname + location.search + location.hash
	return (
		<a
			// Reaches the network, where the page itself may come from this device
			href={`/signin?to=${encodeURIComponent(path)}`}
			// Text the device does not hold lives in this tab, which has to stay
			target={!inPlace && saves.atRisk() ? '_blank' : undefined}
			onClick={(event) => {
				if (!navigator.onLine) {
					event.preventDefault()
					alert('Signing in needs a connection.')
				} else if (inPlace && saves.atRisk()) {
					if (
						confirm(
							'Some text here is not saved yet and may be lost by signing in.\n\nSign in anyway?',
						)
					) {
						discardUnsaved()
					} else event.preventDefault()
				}
			}}
		>
			{label}
		</a>
	)
}

export function SignedOut() {
	const out = useSignedOut()
	if (!out) return null
	return (
		<div className="toast" role="alert">
			<span>You're signed out. Sign in again to get and save changes.</span>
			<SignInAgain />
		</div>
	)
}

const SIGNED_OUT_AFTER = 3000

export async function confirmSignOut() {
	// Half a sign-out would leave the session open
	try {
		await fetch('/api/health', { redirect: 'manual', cache: 'no-store' })
	} catch {
		alert('Signing out needs a connection.')
		return
	}
	await Promise.all(saves.all().map((session) => session.flush()))
	const elsewhere = await askOthers()
	const user = local.state.owner?.user
	const unsent = await drafts.unsent(user)
	const warnings = [
		unsent &&
			`${unsent === 1 ? '1 page has' : `${unsent} pages have`} text that was not sent yet. Signing out deletes it.`,
		saves.atRisk() && 'Some text here is not saved yet and will be lost.',
		elsewhere &&
			'Another tab has text that is not saved yet. Keep that tab open and sign in again to save it.',
	].filter(Boolean)
	if (
		warnings.length &&
		!confirm(`${warnings.join('\n\n')}\n\nSign out anyway?`)
	) {
		return
	}
	discardUnsaved()
	await drafts.forget(user)
	await removeApp().catch((error) => console.warn(error))
	await signOut()
	// Installed on iOS, Access opens over the app, which stays. Once the session
	// has had time to end, being answered means signed in again
	setTimeout(() => setSignedOut(true), SIGNED_OUT_AFTER)
}

// While there is no copy: before the first sync, and after signing out
export function Starting() {
	const error = useLocal((state) => state.error)
	const progress = useLocal((state) => state.progress)
	const gone = useLocal((state) => state.gone)
	const out = useSignedOut()
	return (
		<div className="app">
			<main className="page">
				<div className="content">
					{gone || out ? (
						<>
							<h1>You're signed out</h1>
							<p>
								<SignInAgain label="Sign in" />
							</p>
						</>
					) : error ? (
						<Notice tone="error">{error}</Notice>
					) : (
						<p className="muted" role="status">
							Loading…
							{progress && ` ${progress.done} of ${progress.total}`}
						</p>
					)}
				</div>
			</main>
			<div className="toasts">
				<UpdateNotice />
			</div>
		</div>
	)
}
