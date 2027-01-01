import { useEffect } from 'react'
import { follow, live } from '.'
import { shortName } from '../document/author'
import type { EditorHandle } from '../editor'
import { useMe } from '../local'
import { tintOf } from './presence'

export function useLiveEditor(editor: EditorHandle | null, page: string) {
	const me = useMe()?.user
	useEffect(() => {
		const port = editor?.carets
		if (!port || !page) return
		let queued = false
		let own = false
		// After the editor has finished what it is doing
		const changedHere = (acted: boolean) => {
			own ||= acted
			if (queued) return
			queued = true
			queueMicrotask(() => {
				queued = false
				live.looked(own)
				own = false
				follow.check()
			})
		}
		const resized = () => live.looked()
		let drawn = 0
		const show = () => {
			const carets = live.seen().flatMap(({ id, user, page: on, caret }) => {
				if (on !== page || !caret) return []
				const label = user === me ? 'You' : shortName(user)
				return [{ id, label, tint: tintOf(user), caret }]
			})
			if (carets.length || drawn) port.show(carets)
			drawn = carets.length
		}
		const stops = [
			live.look(page, port.read),
			follow.attach({ page, offset: port.offset, reveal: port.reveal }),
			port.watch(changedHere),
			live.watchPlaces(show),
		]
		const scroll = { capture: true, passive: true }
		document.addEventListener('scroll', live.scrolled, scroll)
		window.addEventListener('resize', resized)
		show()
		changedHere(false)
		return () => {
			for (const stop of stops) stop()
			document.removeEventListener('scroll', live.scrolled, scroll)
			window.removeEventListener('resize', resized)
			port.show([])
		}
	}, [editor, page, me])
}
