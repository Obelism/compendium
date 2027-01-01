// Storage can be blocked or full; remembering is only a convenience
export function readStored(key: string): string | null {
	try {
		return localStorage.getItem(key)
	} catch {
		return null
	}
}

// Set at each sign-out, so that tabs which missed the message still hear
export const SIGNED_OUT = 'signed-out-at'

// What is remembered about this user and their knowledge base
export const COLLAPSED = 'sidebar-collapsed'
export const RECENT_PROJECT = 'recent-project'
export const TREE_EXPANDED = 'tree-expanded'

export function clearStored() {
	for (const key of [COLLAPSED, RECENT_PROJECT, TREE_EXPANDED]) {
		try {
			localStorage.removeItem(key)
		} catch {
			// Blocked, so nothing was kept
		}
	}
}

export function writeStored(key: string, value: string) {
	try {
		localStorage.setItem(key, value)
	} catch {
		// Not remembered
	}
}
