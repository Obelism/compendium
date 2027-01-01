// This tab among the others: signing out, and back in
import type { LocalCopy } from './engine'

type Message =
	| { type: 'signout' }
	| { type: 'signin' }
	| { type: 'ask'; id: string }
	| { type: 'unsaved'; id: string }

export type Channel = {
	postMessage(message: Message): void
	onmessage: ((event: MessageEvent) => void) | null
}

type Browser = {
	// Changes with every sign-out, in any tab
	mark(): string | null
	setMark(): void
	// Any request, whose answer tells whether we are signed in
	probe(): Promise<unknown>
	isSignedOut(): boolean
	watchSignedOut(listener: () => void): void
}

// How long other tabs get to say they hold unsaved text
export const ANSWER_WITHIN = 300

export function createSession(
	local: LocalCopy,
	channel: Channel | undefined,
	browser: Browser,
) {
	let mark = browser.mark()
	let unsaved = () => false
	// Only after being seen signed out does being signed in mean "again": the
	// sign-out may still be under way
	let seenOut = false
	let asking: { id: string; yes: () => void } | undefined

	const drop = () => {
		mark = browser.mark()
		seenOut = browser.isSignedOut()
		void local.forget()
	}

	const resume = () => {
		mark = browser.mark()
		seenOut = false
		void local.resume()
	}

	const missed = () => {
		if (browser.mark() === mark) return false
		drop()
		return true
	}

	return {
		missed,

		holds(check: () => boolean) {
			unsaved = check
		},

		start() {
			if (channel) {
				channel.onmessage = (event) => {
					const data = event.data as Message
					if (data.type === 'signout') drop()
					else if (data.type === 'signin') {
						if (local.state.gone) resume()
					} else if (data.type === 'ask') {
						if (unsaved()) {
							channel.postMessage({ type: 'unsaved', id: data.id })
						}
					} else if (data.id === asking?.id) asking?.yes()
				}
			}
			browser.watchSignedOut(() => {
				if (!local.state.gone) return
				if (browser.isSignedOut()) seenOut = true
				else if (seenOut) resume()
			})
			// A page that loads and syncs is a signed in one
			const stop = local.subscribe(() => {
				if (!local.state.synced) return
				stop()
				channel?.postMessage({ type: 'signin' })
			})
		},

		check() {
			if (missed() || local.state.gone) void browser.probe()
			else void local.sync()
		},

		// Whether any other tab holds text that is not saved
		askOthers() {
			if (!channel) return Promise.resolve(false)
			return new Promise<boolean>((resolve) => {
				const id = Math.random().toString(36).slice(2)
				let found = false
				asking = { id, yes: () => (found = true) }
				channel.postMessage({ type: 'ask', id })
				setTimeout(() => resolve(found), ANSWER_WITHIN)
			})
		},

		async signOut() {
			// Told first, so they stop writing before the database is deleted
			browser.setMark()
			mark = browser.mark()
			channel?.postMessage({ type: 'signout' })
			await local.forget()
		},
	}
}
