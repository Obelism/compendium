import { useMemo, useSyncExternalStore } from 'react'

export function useMedia(query: string) {
	const [media, subscribe] = useMemo(() => {
		const media = matchMedia(query)
		const subscribe = (listener: () => void) => {
			media.addEventListener('change', listener)
			return () => media.removeEventListener('change', listener)
		}
		return [media, subscribe]
	}, [query])
	return useSyncExternalStore(subscribe, () => media.matches)
}

// Same breakpoint as shell.css
export const usePhone = () => useMedia('(max-width: 899px)')
