import { useLayoutEffect, useState } from 'react'
import { follow, nameOf, useFollowing } from '.'
import './live.css'
import { tintOf } from './presence'

// Over the page, so that nothing in it moves
function useBoxOf(id: string, on: boolean) {
	const [box, setBox] = useState<DOMRect>()
	useLayoutEffect(() => {
		const element = document.getElementById(id)
		if (!on || !element) return
		const measure = () => setBox(element.getBoundingClientRect())
		const observer = new ResizeObserver(measure)
		observer.observe(element)
		window.addEventListener('resize', measure)
		measure()
		return () => {
			observer.disconnect()
			window.removeEventListener('resize', measure)
		}
	}, [id, on])
	return box
}

export function Following() {
	const { user, note } = useFollowing()
	const box = useBoxOf('content', !!user)
	if (!user) {
		return (
			note && (
				<div className="toasts" role="status">
					<div className="toast">{note}</div>
				</div>
			)
		)
	}
	if (!box) return null
	const { top, left, width, height } = box
	return (
		<div
			className={`follow-frame ${tintOf(user)}`}
			style={{ top, left, width, height }}
		>
			<div className="follow-pill">
				<span role="status">Following {nameOf(user)}</span>
				<span aria-hidden="true">·</span>
				<button
					type="button"
					// Keeps the caret where it is
					onPointerDown={(event) => event.preventDefault()}
					onClick={follow.stop}
				>
					Stop
				</button>
			</div>
		</div>
	)
}
