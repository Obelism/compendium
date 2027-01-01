import { useEffect, useRef, useState } from 'react'
import { api, message, useData, type Doc } from '../api'
import { local, useMe } from '../local'
import { Markdown } from '../Markdown'
import { Dialog, Loading, Notice, when } from '../ui'
import { label, who, type Revision } from './author'
import type { Session } from './store'

export { who, type Revision }

export function History({
	session,
	initialVersion,
	onClose,
}: {
	session: Session
	initialVersion?: number
	onClose: () => void
}) {
	const { id, version } = session.state.doc
	const me = useMe()
	const { data, error } = useData<{ revisions: Revision[] }>(
		`/documents/${id}/revisions`,
	)
	const [selected, setSelected] = useState(initialVersion)
	const view = useData<
		Revision & {
			body: string
			tags: string[]
			properties: Record<string, unknown>
		}
	>(selected ? `/documents/${id}/revisions/${selected}` : null)
	const [failure, setFailure] = useState('')
	const list = useRef<HTMLUListElement>(null)

	useEffect(() => {
		list.current
			?.querySelector('[aria-pressed="true"]')
			?.parentElement?.scrollIntoView({ block: 'nearest' })
	}, [data, view.data])

	const restore = async () => {
		if (!(await session.flush())) {
			setFailure('Your changes are not saved yet, so nothing was restored.')
			return
		}
		try {
			const restored = await api<Doc>(
				`/documents/${id}/revisions/${selected}/restore`,
				'POST',
				{ base_version: session.state.doc.version },
			)
			local.put(restored)
			session.restored(restored)
			onClose()
		} catch (thrown) {
			setFailure(message(thrown))
		}
	}

	return (
		<Dialog title="History" onClose={onClose} wide>
			{!data && <Loading error={error} />}
			<ul className="list revisions" ref={list}>
				{data?.revisions.map((r) => (
					<li key={r.version}>
						<button
							type="button"
							className="quiet"
							aria-pressed={selected === r.version}
							onClick={() => setSelected(r.version)}
						>
							Version {r.version}
							{r.version === version && ' (current)'}
						</button>
						<span className="muted">
							{label(r, me?.user)} · {when(r.created_at)}
						</span>
					</li>
				))}
			</ul>
			{view.data && (
				<section className="revision" aria-label={`Version ${selected}`}>
					<p className="muted">Version {view.data.version}</p>
					<h3>{view.data.title}</h3>
					{view.data.tags.length > 0 && (
						<p className="muted">{view.data.tags.join(', ')}</p>
					)}
					{Object.entries(view.data.properties).map(([name, value]) => (
						<p key={name} className="muted">
							{name}: {String(value)}
						</p>
					))}
					<Markdown text={view.data.body} demote />
					{selected !== version && (
						<div className="row end">
							<button type="button" className="primary" onClick={restore}>
								Restore this version
							</button>
						</div>
					)}
				</section>
			)}
			{failure && <Notice tone="error">{failure}</Notice>}
		</Dialog>
	)
}
