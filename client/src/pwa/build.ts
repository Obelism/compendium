// What the build adds to the service worker: one build's files and their version

// Everything the app is made of, so that it opens without a connection
export const precacheList = (names: string[]) =>
	names
		.filter((name) => name === 'index.html' || name.startsWith('assets/'))
		.filter((name) => !name.endsWith('.map'))
		.map((name) => `/${name}`)
		.sort()

// Assets are named after their content, so only the page's text is hashed
export async function serviceWorker(
	source: string,
	names: string[],
	page: string,
) {
	const files = precacheList(names)
	if (!files.includes('/index.html')) throw new Error('No page to precache')
	const digest = await crypto.subtle.digest(
		'SHA-256',
		new TextEncoder().encode(JSON.stringify([source, files, page])),
	)
	const version = Array.from(new Uint8Array(digest).slice(0, 8), (byte) =>
		byte.toString(16).padStart(2, '0'),
	).join('')
	return `const VERSION = ${JSON.stringify(version)}\nconst FILES = ${JSON.stringify(files)}\n${source}`
}
