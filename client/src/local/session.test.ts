import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LocalCopy } from './engine'
import { createSession, type Channel } from './session'

beforeEach(() => {
	vi.useFakeTimers()
})
afterEach(() => {
	vi.useRealTimers()
})

// Tabs of one browser: a channel, a mark in storage and one sign-in
function browser() {
	const channels: Channel[] = []
	const shared = { mark: null as string | null, signedIn: true, marks: 0 }
	const tab = () => {
		const channel: Channel = {
			onmessage: null,
			postMessage: (data) => {
				for (const other of channels) {
					if (other === channel) continue
					queueMicrotask(() => other.onmessage?.({ data } as MessageEvent))
				}
			},
		}
		channels.push(channel)
		let refused = false
		let watch = () => {}
		const listeners = new Set<() => void>()
		const state = { gone: false, synced: false }
		const emit = () => listeners.forEach((listener) => listener())
		const local = {
			state,
			subscribe: (listener: () => void) => {
				listeners.add(listener)
				return () => listeners.delete(listener)
			},
			forget: vi.fn(async () => {
				Object.assign(state, { gone: true, synced: false })
			}),
			resume: vi.fn(async () => {
				state.gone = false
			}),
			sync: vi.fn(async () => {
				state.synced = true
				emit()
			}),
		}
		const session = createSession(local as unknown as LocalCopy, channel, {
			mark: () => shared.mark,
			setMark: () => {
				shared.mark = `out ${++shared.marks}`
			},
			probe: async () => {
				if (refused === !shared.signedIn) return
				refused = !shared.signedIn
				watch()
			},
			isSignedOut: () => refused,
			watchSignedOut: (listener) => (watch = listener),
		})
		return { session, local }
	}
	return { tab, shared }
}

const settle = () => vi.advanceTimersByTimeAsync(0)

describe('signing out among tabs', () => {
	it('asks the others whether they hold unsaved text', async () => {
		const { tab } = browser()
		const [one, two] = [tab(), tab()]
		one.session.start()
		two.session.start()
		let unsaved = true
		two.session.holds(() => unsaved)
		const ask = async () => {
			const answer = one.session.askOthers()
			await vi.advanceTimersByTimeAsync(300)
			return answer
		}
		expect(await ask()).toBe(true)
		unsaved = false
		expect(await ask()).toBe(false)
	})

	it('has the others drop their copy, and come back only once signed in again', async () => {
		const { tab, shared } = browser()
		const [one, two] = [tab(), tab()]
		one.session.start()
		two.session.start()
		await one.session.signOut()
		await settle()
		expect(two.local.state.gone).toBe(true)
		// The sign-out is still under way, so being answered means nothing
		two.session.check()
		await settle()
		expect(two.local.resume).not.toHaveBeenCalled()
		shared.signedIn = false
		two.session.check()
		await settle()
		expect(two.local.state.gone).toBe(true)
		shared.signedIn = true
		two.session.check()
		await settle()
		expect(two.local.state.gone).toBe(false)
	})

	it('comes back when another tab has loaded signed in', async () => {
		const { tab } = browser()
		const [one, two] = [tab(), tab()]
		one.session.start()
		two.session.start()
		await one.session.signOut()
		await settle()
		const fresh = tab()
		fresh.session.start()
		await fresh.local.sync()
		await settle()
		expect(two.local.state.gone).toBe(false)
	})

	it('hears of a sign-out whose message it missed', async () => {
		const { tab } = browser()
		const [one, two] = [tab(), tab()]
		await one.session.signOut()
		expect(two.local.state.gone).toBe(false)
		expect(two.session.missed()).toBe(true)
		expect(two.local.state.gone).toBe(true)
		expect(two.session.missed()).toBe(false)
	})
})
