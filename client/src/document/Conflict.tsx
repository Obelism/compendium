import { useRef, useState } from 'react'
import { own } from '../../../src/service/shared'
import { api, type Doc } from '../api'
import type { Fields } from './fields'
import type { Session, State } from './store'

// Everything typed, readable enough to copy back
function describe(
	draft: Fields,
	doc: Doc,
	titles: Record<string, string>,
): string {
	const properties = (doc.collection?.fields ?? []).map((field) => {
		const value = [own(draft.properties, field.name) ?? []]
			.flat()
			.map((item) =>
				field.type === 'relation'
					? (own(titles, String(item)) ?? `/d/${item}`)
					: String(item),
			)
		return `${field.name}: ${value.join(' | ')}`
	})
	return [
		`Title: ${draft.title}`,
		`Tags: ${draft.tags.join(', ')}`,
		...properties,
		'',
		draft.body,
	].join('\n')
}

// Links added since loading have no known title yet
async function relationTitles({ doc, draft }: State) {
	const titles = { ...doc.related }
	const linked = (doc.collection?.fields ?? [])
		.filter((field) => field.type === 'relation')
		.flatMap((field) => [own(draft.properties, field.name) ?? []].flat())
	await Promise.all(
		linked.map(async (item) => {
			const id = String(item)
			if (own(titles, id)) return
			const target = await api<Doc>(`/documents/${id}`).catch(() => null)
			if (target) titles[id] = target.title
		}),
	)
	return titles
}

export function Conflict({ session }: { session: Session }) {
	const takeTheirs = async () => {
		const titles = await relationTitles(session.state)
		const { draft, doc } = session.state
		session.takeTheirs(describe(draft, doc, titles))
	}
	return (
		<div className="notice warn document-conflict" role="alert">
			<span>This page was changed elsewhere while you were typing.</span>
			<div className="row">
				<button
					type="button"
					className="primary"
					onClick={() => session.keepMine()}
				>
					Keep mine
				</button>
				<button type="button" onClick={takeTheirs}>
					Use theirs
				</button>
			</div>
		</div>
	)
}

export function Kept({ text, session }: { text: string; session: Session }) {
	const area = useRef<HTMLTextAreaElement>(null)
	const [status, setStatus] = useState('')
	const copy = async () => {
		try {
			await navigator.clipboard.writeText(text)
			setStatus('Copied')
		} catch {
			// No clipboard over plain http
			area.current?.select()
			setStatus('Selected, press Ctrl+C or ⌘C')
		}
	}
	return (
		<details className="notice document-kept" open>
			<summary>Your unsaved text</summary>
			<textarea
				ref={area}
				aria-label="Your unsaved text"
				readOnly
				rows={Math.min(text.split('\n').length + 1, 16)}
				value={text}
			/>
			<div className="row">
				<button type="button" onClick={copy}>
					Copy
				</button>
				<button type="button" onClick={() => session.discardKept()}>
					Discard
				</button>
				<span className="muted" role="status">
					{status}
				</span>
			</div>
		</details>
	)
}
