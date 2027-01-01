import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import {
	cycleHeading,
	toggleBold,
	toggleChecklist,
	toggleItalic,
	toggleList,
} from './commands'
import { Icon } from '../icons'
import type { EditorHandle } from './index'
import { link } from './setup'
import { openSlash } from './slash'
import { TOUCH } from './touch'

function useMedia(query: string) {
	const subscribe = useCallback(
		(listener: () => void) => {
			const media = matchMedia(query)
			media.addEventListener('change', listener)
			return () => media.removeEventListener('change', listener)
		},
		[query],
	)
	return useSyncExternalStore(subscribe, () => matchMedia(query).matches)
}

// How far the keyboard covers the layout viewport, which iOS doesn't resize
function useKeyboardInset(on: boolean) {
	const [inset, setInset] = useState(0)
	useEffect(() => {
		const viewport = window.visualViewport
		if (!on || !viewport) return
		const measure = () =>
			setInset(
				Math.max(
					0,
					document.documentElement.clientHeight -
						viewport.height -
						viewport.offsetTop,
				),
			)
		measure()
		viewport.addEventListener('resize', measure)
		viewport.addEventListener('scroll', measure)
		return () => {
			viewport.removeEventListener('resize', measure)
			viewport.removeEventListener('scroll', measure)
		}
	}, [on])
	return inset
}

const BUTTONS = [
	{ label: 'Insert', content: '/', run: openSlash },
	{ label: 'Bold', content: <b>B</b>, run: toggleBold },
	{ label: 'Italic', content: <i>I</i>, run: toggleItalic },
	{ label: 'Heading', content: 'H', run: cycleHeading },
	{ label: 'List', content: <Icon name="list" />, run: toggleList },
	{
		label: 'Checklist',
		content: <Icon name="checklist" />,
		run: toggleChecklist,
	},
	{ label: 'Link', content: <Icon name="link" />, run: link },
]

export function EditorToolbar({ editor }: { editor: EditorHandle | null }) {
	const subscribe = useCallback(
		(listener: () => void) => editor?.subscribe(listener) ?? (() => {}),
		[editor],
	)
	const focused = useSyncExternalStore(
		subscribe,
		() => editor?.isFocused() ?? false,
	)
	const touch = useMedia(TOUCH)
	const shown = focused && touch && !editor?.view?.state.readOnly
	const inset = useKeyboardInset(shown)
	if (!shown) return null
	return (
		<div
			className="kb-toolbar"
			role="toolbar"
			aria-label="Formatting"
			style={{ bottom: inset }}
			// The editor keeps focus, and the keyboard stays up
			onPointerDown={(event) => event.preventDefault()}
			onMouseDown={(event) => event.preventDefault()}
		>
			{BUTTONS.map(({ label, content, run }) => (
				<button
					key={label}
					type="button"
					aria-label={label}
					onClick={() => editor?.view && run(editor.view)}
				>
					{content}
				</button>
			))}
			<button type="button" aria-label="Undo" onClick={() => editor?.undo()}>
				<Icon name="undo" />
			</button>
		</div>
	)
}
