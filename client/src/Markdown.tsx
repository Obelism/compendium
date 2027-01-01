import { useRef, useState, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { followLink } from './router'
import { safeUrl } from './url'

function CodeBlock({ children }: { children?: ReactNode }) {
	const ref = useRef<HTMLPreElement>(null)
	const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
	const [status, setStatus] = useState('')
	const copy = async () => {
		const pre = ref.current
		if (!pre) return
		try {
			await navigator.clipboard.writeText(pre.textContent.replace(/\n$/, ''))
			setStatus('Copied')
		} catch {
			// No clipboard over plain http: select it for a manual copy
			getSelection()?.selectAllChildren(pre)
			setStatus('Selected, press Ctrl+C or ⌘C')
		}
		clearTimeout(timer.current)
		timer.current = setTimeout(() => setStatus(''), 3000)
	}
	return (
		<div className="code">
			<div className="code-bar">
				<span role="status" className="muted">
					{status}
				</span>
				<button type="button" aria-label="Copy code" onClick={copy}>
					Copy
				</button>
			</div>
			<pre ref={ref} tabIndex={0}>
				{children}
			</pre>
		</div>
	)
}

export function Markdown({
	text,
	demote,
}: {
	text: string
	/** The page already has its h1 */
	demote?: boolean
}) {
	return (
		<div className="markdown">
			<ReactMarkdown
				remarkPlugins={[remarkGfm]}
				skipHtml
				urlTransform={safeUrl}
				components={{
					...(demote && {
						h1: ({ children }) => <h2 className="h1">{children}</h2>,
					}),
					a: ({ href, children }) => {
						if (!href) return <span>{children}</span>
						if (href.startsWith('/')) {
							return (
								<a href={href} onClick={(event) => followLink(event, href)}>
									{children}
								</a>
							)
						}
						return href.startsWith('#') ? (
							<a href={href}>{children}</a>
						) : (
							<a href={href} target="_blank" rel="noopener noreferrer">
								{children}
							</a>
						)
					},
					// Loading a remote image would leak that the document was read
					img: ({ src, alt }) =>
						typeof src === 'string' && src ? (
							<a href={src} target="_blank" rel="noopener noreferrer">
								Image: {alt || src}
							</a>
						) : (
							<span>{alt}</span>
						),
					pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
					table: ({ children }) => (
						<div className="scroll">
							<table>{children}</table>
						</div>
					),
				}}
			>
				{text}
			</ReactMarkdown>
		</div>
	)
}
