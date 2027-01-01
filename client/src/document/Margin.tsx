import { useEffect, useRef, useState } from 'react'
import { useData } from '../api'
import { useMe, useView } from '../local'
import { backlinks } from '../local/views'
import type { EditorHandle } from '../editor'
import { useMedia } from '../media'
import { useProjects } from '../projects'
import { Link } from '../router'
import { shortDate, time } from '../when'
import { who, type Revision } from './History'
import { OnThisPage } from './OnThisPage'
import type { State } from './store'
import { collapse, type Change } from './timeline'

const LINKS = 5
const CHANGES = 3

function LinkedFrom({ id, project }: { id: string; project: string }) {
	const data = useView((copy) => backlinks(copy, id), `backlinks ${id}`)
	const projects = useProjects()
	const [all, setAll] = useState(false)
	if (!data?.documents.length) return null
	const { documents, truncated } = data
	return (
		<nav className="margin-section" aria-labelledby="linked-from">
			<h2 id="linked-from">Linked from</h2>
			<ul>
				{(all ? documents : documents.slice(0, LINKS)).map((page) => (
					<li key={page.id}>
						<Link href={`/d/${page.id}`}>{page.title}</Link>
						{page.project !== project && (
							<span className="margin-note">
								{projects.find((p) => p.slug === page.project)?.name ??
									page.project}
							</span>
						)}
					</li>
				))}
			</ul>
			{!all && documents.length > LINKS && (
				<button
					type="button"
					className="margin-more"
					onClick={() => setAll(true)}
				>
					Show all {documents.length}
					{truncated && '+'}
				</button>
			)}
		</nav>
	)
}

function Changes({
	state,
	onHistory,
}: {
	state: State
	onHistory: (version?: number) => void
}) {
	const { doc, pending } = state
	const me = useMe()?.user
	const { data, error, reload } = useData<{ revisions: Revision[] }>(
		`/documents/${doc.id}/revisions?limit=100`,
	)
	// Autosaves of the text refresh no other view
	const fetched = useRef(doc.version)
	useEffect(() => {
		if (fetched.current === doc.version) return
		fetched.current = doc.version
		reload()
	}, [doc.version, reload])
	if (error && !data) return null

	const editing: Change = {
		author: me ?? '',
		source: 'web',
		created_at: new Date().toISOString(),
	}
	const changes: Change[] | undefined =
		data && (pending ? [editing, ...data.revisions] : data.revisions)

	return (
		<nav className="margin-section" aria-labelledby="page-history">
			<h2 id="page-history">History</h2>
			{changes && (
				<>
					<ul>
						{collapse(changes)
							.slice(0, CHANGES)
							.map(({ version, ...change }) => (
								<li key={version ?? 'now'}>
									{version ? (
										<button type="button" onClick={() => onHistory(version)}>
											{version === 1 ? 'Created' : 'Edited'} by{' '}
											{who(change, me)}
											<time
												className="margin-note"
												dateTime={change.created_at}
											>
												{shortDate(change.created_at)},{' '}
												{time(change.created_at)}
											</time>
										</button>
									) : (
										<>
											You’re editing now
											<span className="margin-note">Saves as you type</span>
										</>
									)}
								</li>
							))}
					</ul>
					<button
						type="button"
						className="margin-more"
						onClick={() => onHistory()}
					>
						All versions
					</button>
				</>
			)}
		</nav>
	)
}

export function Margin({
	state,
	editor,
	onHistory,
}: {
	state: State
	editor: EditorHandle | null
	onHistory: (version?: number) => void
}) {
	const { id, project } = state.doc
	// Where document.css reserves the column
	const wide = useMedia('(min-width: 1378px)')
	const [open, setOpen] = useState(false)
	const sections = (
		<>
			<LinkedFrom id={id} project={project} />
			<Changes state={state} onHistory={onHistory} />
		</>
	)
	return wide ? (
		<aside className="margin" aria-label="About this page">
			<OnThisPage editor={editor} body={state.draft.body} />
			{sections}
		</aside>
	) : (
		<details
			className="margin-details"
			open={open}
			onToggle={(event) => setOpen(event.currentTarget.open)}
		>
			<summary>Details</summary>
			{/* Nothing is fetched until asked for */}
			{open && <div>{sections}</div>}
		</details>
	)
}
