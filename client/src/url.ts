// Markdown is untrusted: only web and mail links, and paths on this app.
// "//host" and "/\host" would leave the app.
export function safeUrl(url: string): string {
	if (/[\s\p{Cc}]/u.test(url)) return ''
	return /^(https?:\/\/|mailto:|#|\/(?![/\\]))/i.test(url) ? url : ''
}
