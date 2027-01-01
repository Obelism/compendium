import { useState } from 'react'
import { reloadForUpdate, useUpdateReady } from './app'

export function UpdateNotice() {
	const ready = useUpdateReady()
	const [held, setHeld] = useState(false)
	if (!ready) return null
	return (
		<div className="toast" role="status">
			<span>
				{held
					? 'Not reloaded: some text is not saved yet.'
					: 'A new version is ready.'}
			</span>
			<button
				type="button"
				onClick={() => void reloadForUpdate().then((done) => setHeld(!done))}
			>
				Reload
			</button>
		</div>
	)
}
