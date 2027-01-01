import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { EditorHandle } from '../editor'
import { activeHeading, outline, type Entry } from './outline'

const DEBOUNCE = 200
// How far down the scroller a heading starts to count
const LINE = 120

export function OnThisPage({
	editor,
	body,
}: {
	editor: EditorHandle | null
	body: string
}) {
	const [entries, setEntries] = useState<Entry[]>([])
	const [active, setActive] = useState(0)
	// A heading near the end can't reach the top, so a click holds until the next input
	const picked = useRef<number>(undefined)
	const current = useRef<HTMLButtonElement>(null)
	const shown = entries.length > 1

	// Before paint, so the sections below don't move
	useLayoutEffect(() => {
		if (editor) setEntries(outline(editor.getHeadings()))
	}, [editor])

	useEffect(() => {
		if (!editor) return
		const timer = setTimeout(
			() => setEntries(outline(editor.getHeadings())),
			DEBOUNCE,
		)
		return () => clearTimeout(timer)
	}, [editor, body])

	useEffect(() => {
		const view = editor?.view
		const scroller = view?.dom.closest('.page')
		if (!view || !scroller || !shown) return
		let frame = 0
		const measure = () => {
			frame = 0
			if (picked.current !== undefined) return setActive(picked.current)
			const { top, bottom } = scroller.getBoundingClientRect()
			const { scrollTop, scrollHeight, clientHeight } = scroller
			setActive(
				activeHeading(
					entries.map(
						({ pos }) =>
							view.documentTop +
							view.lineBlockAt(Math.min(pos, view.state.doc.length)).top,
					),
					{
						line: top + LINE,
						bottom,
						atEnd:
							scrollTop > 0 && scrollTop + clientHeight >= scrollHeight - 1,
					},
				),
			)
		}
		const schedule = () => (frame ||= requestAnimationFrame(measure))
		const release = () => {
			picked.current = undefined
		}
		const inputs = ['wheel', 'touchstart', 'keydown', 'pointerdown']
		for (const type of inputs) addEventListener(type, release, true)
		addEventListener('scroll', schedule, { capture: true, passive: true })
		addEventListener('resize', schedule)
		schedule()
		return () => {
			cancelAnimationFrame(frame)
			for (const type of inputs) removeEventListener(type, release, true)
			removeEventListener('scroll', schedule, true)
			removeEventListener('resize', schedule)
		}
	}, [editor, entries, shown])

	// Only the margin's own scroll: scrollIntoView would move the page too
	useEffect(() => {
		const button = current.current
		const margin = button?.closest('.margin')
		if (!button || !margin) return
		const item = button.getBoundingClientRect()
		const box = margin.getBoundingClientRect()
		if (item.top < box.top) margin.scrollTop -= box.top - item.top
		else if (item.bottom > box.bottom) {
			margin.scrollTop += item.bottom - box.bottom
		}
	}, [active])

	if (!shown) return null
	return (
		<nav className="margin-section margin-outline" aria-labelledby="outline">
			<h2 id="outline">On this page</h2>
			<ul>
				{entries.map((entry, i) => (
					<li key={i} style={{ paddingLeft: entry.indent * 12 }}>
						<button
							type="button"
							ref={i === active ? current : undefined}
							aria-current={i === active ? 'location' : undefined}
							onClick={() => {
								picked.current = i
								setActive(i)
								editor?.scrollToHeading(entry)
							}}
						>
							{entry.text}
						</button>
					</li>
				))}
			</ul>
		</nav>
	)
}
