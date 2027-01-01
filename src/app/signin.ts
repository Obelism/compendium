const BASE = 'http://host.invalid'

// Where to go after signing in: a path on this origin, whatever was asked
export function returnPath(to: string | undefined): string {
	// Browsers read a backslash as a slash and drop tabs and newlines
	if (!to?.startsWith('/') || /[\\\p{Cc}]/u.test(to)) return '/'
	let url: URL
	try {
		url = new URL(to, BASE)
	} catch {
		// Such as a host that cannot be read
		return '/'
	}
	if (
		url.origin !== BASE ||
		url.pathname.startsWith('//') ||
		/%2f|%5c/i.test(url.pathname)
	) {
		return '/'
	}
	return url.pathname + url.search + url.hash
}
