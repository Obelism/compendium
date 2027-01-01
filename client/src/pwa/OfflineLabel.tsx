import { useSyncExternalStore } from 'react'
import { useLocal } from '../local'
import { useSignedOut } from '../session'

const watchOnline = (listener: () => void) => {
	addEventListener('online', listener)
	addEventListener('offline', listener)
	return () => {
		removeEventListener('online', listener)
		removeEventListener('offline', listener)
	}
}

// No connection, or no server
export function useOffline() {
	const failing = useLocal((state) => state.failing)
	const online = useSyncExternalStore(
		watchOnline,
		() => navigator.onLine !== false,
	)
	return !online || failing
}

const MEANING = "You're looking at the copy on this device"

export function OfflineLabel() {
	const offline = useOffline()
	const out = useSignedOut()
	if (!offline || out) return null
	return (
		<span className="offline muted" role="status" title={MEANING}>
			Offline<span className="sr-only">. {MEANING}</span>
		</span>
	)
}
