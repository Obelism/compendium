import {
	useSyncExternalStore,
	type AnchorHTMLAttributes,
	type MouseEvent,
} from 'react'

const listeners = new Set<() => void>()
let current = location.pathname

const emit = () => {
	current = location.pathname
	for (const listener of listeners) listener()
}

export function navigate(to: string, replace = false, state: unknown = null) {
	const samePage = new URL(to, location.href).pathname === current
	history[replace || samePage ? 'replaceState' : 'pushState'](state, '', to)
	emit()
}

// Also fires for hash links
addEventListener('popstate', emit)

export const watchPath = (listener: () => void) => {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

export const usePath = () => useSyncExternalStore(watchPath, () => current)

// Which new page a history entry of /new is about
export const useDraftKey = () =>
	useSyncExternalStore(
		watchPath,
		() => (history.state as { draft?: string } | null)?.draft ?? 'new',
	)

export function followLink(event: MouseEvent, href: string) {
	if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return
	event.preventDefault()
	navigate(href)
}

export function Link({
	href,
	...props
}: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) {
	const path = usePath()
	return (
		<a
			{...props}
			href={href}
			aria-current={path === href ? 'page' : props['aria-current']}
			onClick={(event) => followLink(event, href)}
		/>
	)
}
