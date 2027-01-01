import type { EditorView } from '@codemirror/view'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reveal } from './carets'

describe('revealing', () => {
	const scroller = {
		scrollTop: 40,
		getBoundingClientRect: () => ({ bottom: 800 }),
		scrollBy: vi.fn(),
		scrollTo: vi.fn(),
		addEventListener: vi.fn(),
		removeEventListener: vi.fn(),
	}
	const view = (top: number) =>
		({
			dom: { closest: () => scroller },
			state: { doc: { length: 100 } },
			coordsAtPos: () => ({ top, bottom: top + 20 }),
		}) as unknown as EditorView
	let calm: boolean

	beforeEach(() => {
		calm = false
		vi.clearAllMocks()
		vi.stubGlobal('document', { querySelector: () => null })
		vi.stubGlobal('window', { innerHeight: 800 })
		vi.stubGlobal('matchMedia', () => ({ matches: calm }))
	})
	afterEach(() => vi.unstubAllGlobals())

	it('halts a smooth scroll at once when called off', () => {
		const cancel = reveal(view(2000), 5, false)
		expect(scroller.scrollBy).toHaveBeenCalledWith(
			expect.objectContaining({ behavior: 'smooth' }),
		)
		cancel()
		expect(scroller.scrollTo).toHaveBeenCalledWith({
			top: 40,
			behavior: 'instant',
		})
		expect(scroller.removeEventListener).toHaveBeenCalled()
	})

	it('has nothing to halt when nothing glides', () => {
		reveal(view(200), 5, false)()
		calm = true
		reveal(view(2000), 5, false)()
		expect(scroller.scrollTo).not.toHaveBeenCalled()
	})
})
