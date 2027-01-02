import { useState } from 'react'
import { LIST_MAX } from '../../src/service/limits'
import { SHARED_SLUG } from '../../src/service/shared'
import { api, enc, message, type Doc, type Folder, type Tree } from './api'
import { usePlace } from './crumbs'
import {
	FolderDialog,
	NewCollection,
	NewProject,
	ParentSelect,
} from './dialogs'
import { FolderTile, ProjectTile } from './icons'
import { CollectionRows, folderHref, FolderRows, PageRows } from './lists'
import { Overview, Row, Section } from './Overview'
import { label } from './document/author'
import { local, refresh, useMe, useView } from './local'
import { archivedDocuments, projectRecent } from './local/views'
import { Link, navigate } from './router'
import { Page } from './TopBar'
import { Field, Notice } from './ui'
import { shortDate, stamp } from './when'

const FOLDER_PAGES = 8
const RECENT_SHOWN = 5

function FolderSection({ tree, folder }: { tree: Tree; folder: Folder }) {
	const folders = tree.folders.filter((f) => f.parentId === folder.id)
	const documents = tree.documents.filter((d) => d.folderId === folder.id)
	const empty = !folders.length && !documents.length
	return (
		<section className="folder-section">
			<h2>
				<Link
					href={folderHref(tree, folder.id)}
					className="entry"
					title={folder.description || undefined}
				>
					<span className="entry-icon">
						<FolderTile folder={folder} size="large" />
					</span>
					<span className="entry-text">
						<span className="entry-title">{folder.name}</span>
					</span>
					{empty && <span className="entry-meta">No pages yet</span>}
				</Link>
			</h2>
			{!empty && (
				<ul className="entries">
					<FolderRows tree={tree} folders={folders} />
					<PageRows documents={documents.slice(0, FOLDER_PAGES)} />
					{documents.length > FOLDER_PAGES && (
						<li>
							<Link
								href={folderHref(tree, folder.id)}
								className="entry show-all"
							>
								Show all {documents.length}
								<span className="sr-only"> pages in {folder.name}</span>
							</Link>
						</li>
					)}
				</ul>
			)}
		</section>
	)
}

function RecentChanges({ slug }: { slug: string }) {
	const recent = useView(
		(copy) => projectRecent(copy, slug).slice(0, RECENT_SHOWN),
		`recent ${slug}`,
	)
	const me = useMe()?.user
	return (
		<section>
			<h2>Recent changes</h2>
			{recent?.length === 0 && <p className="muted">No changes yet.</p>}
			<ul>
				{recent?.map((d) => (
					<li key={d.id}>
						<Link href={`/d/${d.id}`}>
							<span>{d.title}</span>
							<span className="aside-note">
								{label({ source: d.source, author: d.updated_by }, me)},{' '}
								<time dateTime={d.updated_at}>{stamp(d.updated_at)}</time>
							</span>
						</Link>
					</li>
				))}
			</ul>
		</section>
	)
}

export function ProjectPage({ tree }: { tree: Tree }) {
	const { project } = tree
	const [dialog, setDialog] = useState<
		'folder' | 'collection' | 'sub-project'
	>()
	const close = () => setDialog(undefined)
	const folders = tree.folders.filter((f) => !f.parentId)
	const loose = tree.documents.filter((d) => !d.folderId)
	const subProjects = tree.sub_projects ?? []
	const { crumbs, tile } = usePlace(project.slug)
	const settings = `/p/${project.slug}/settings`
	const archived = `/p/${project.slug}/archived`
	const empty =
		!folders.length &&
		!loose.length &&
		!tree.collections.length &&
		!subProjects.length

	return (
		<Page
			wide
			crumbs={crumbs}
			tile={tile}
			menu={[
				{ label: 'New folder', onSelect: () => setDialog('folder') },
				{ label: 'New collection', onSelect: () => setDialog('collection') },
				...(!tree.parent && project.slug !== SHARED_SLUG
					? [
							{
								label: 'New sub-project',
								onSelect: () => setDialog('sub-project'),
							},
						]
					: []),
				{ label: 'Settings', onSelect: () => navigate(settings) },
				{ label: 'Archived pages', onSelect: () => navigate(archived) },
			]}
		>
			<Overview
				aside={
					<div className="project-aside">
						<RecentChanges slug={project.slug} />
						<nav aria-labelledby="project-links">
							<h2 id="project-links">Project</h2>
							<ul>
								<li>
									<Link href={archived}>Archived pages</Link>
								</li>
								<li>
									<Link href={settings}>Settings</Link>
								</li>
							</ul>
						</nav>
					</div>
				}
			>
				<header className="intro">
					<h1>{project.name}</h1>
					{project.description && <p>{project.description}</p>}
					{tree.parent && (
						<p className="parent">
							Sub-project of{' '}
							<Link href={`/p/${tree.parent.slug}`}>{tree.parent.name}</Link>
						</p>
					)}
				</header>
				{project.status === 'archived' && (
					<Notice tone="warn">This project is archived.</Notice>
				)}

				{empty && (
					<p className="empty">
						Nothing here yet. Create a page, or add a folder from the “…” menu.
					</p>
				)}
				{!!folders.length && (
					<div className="folder-sections">
						{folders.map((folder) => (
							<FolderSection key={folder.id} tree={tree} folder={folder} />
						))}
					</div>
				)}
				{!!loose.length && (
					<Section title="Other pages">
						<ul className="entries">
							<PageRows documents={loose} />
						</ul>
					</Section>
				)}
				{!!tree.collections.length && (
					<Section title="Collections">
						<ul className="entries">
							<CollectionRows tree={tree} collections={tree.collections} />
						</ul>
					</Section>
				)}
				{!!subProjects.length && (
					<Section title="Sub-projects">
						<ul className="entries">
							{subProjects.map((p) => (
								<Row
									key={p.slug}
									href={`/p/${p.slug}`}
									icon={<ProjectTile name={p.name} size="large" />}
									title={p.name}
									detail={p.description}
									meta={p.status === 'archived' && 'Archived'}
								/>
							))}
						</ul>
					</Section>
				)}
			</Overview>

			{dialog === 'folder' && <FolderDialog tree={tree} onClose={close} />}
			{dialog === 'sub-project' && (
				<NewProject parent={project.slug} onClose={close} />
			)}
			{dialog === 'collection' && <NewCollection tree={tree} onClose={close} />}
		</Page>
	)
}

function ArchiveProject({
	project,
	parent,
}: {
	project: Tree['project']
	parent: boolean
}) {
	const archived = project.status === 'archived'
	const [state, setState] = useState({ busy: false, done: '', error: '' })
	const action = `${archived ? 'Restore' : 'Archive'} project`
	const toggle = async () => {
		if (state.busy) return
		setState({ busy: true, done: '', error: '' })
		try {
			await api(`/projects/${enc(project.slug)}`, 'PATCH', {
				status: archived ? 'active' : 'archived',
			})
			await refresh()
			const done = `Project ${archived ? 'restored' : 'archived'}`
			setState({ busy: false, done, error: '' })
		} catch (thrown) {
			setState({ busy: false, done: '', error: message(thrown) })
		}
	}
	return (
		<section className="settings">
			<h2>{action}</h2>
			<p className="muted">
				{archived
					? 'This project is archived.'
					: `Hides it${parent ? ' and its sub-projects' : ''} from the sidebar. Nothing is deleted: search still finds its pages, and you can restore it.`}
			</p>
			{state.error && <Notice tone="error">{state.error}</Notice>}
			<div className="row">
				<button
					type="button"
					className={archived ? undefined : 'danger'}
					// `disabled` would drop focus
					aria-disabled={state.busy}
					onClick={toggle}
				>
					{action}
				</button>
				<span role="status" className="muted">
					{state.done}
				</span>
			</div>
		</section>
	)
}

export function SettingsPage({ tree }: { tree: Tree }) {
	const { project } = tree
	// Untouched fields follow the project, and only edited ones are sent
	const [edits, setEdits] = useState<{
		name?: string
		description?: string
		parent?: string
	}>({})
	const {
		name = project.name,
		description = project.description,
		parent = project.parent ?? '',
	} = edits
	const edit = (part: typeof edits) => setEdits({ ...edits, ...part })
	const hasSubProjects = !!tree.sub_projects
	const [state, setState] = useState({ saved: false, error: '' })
	const { crumbs, tile } = usePlace(project.slug)
	return (
		<Page wide crumbs={[...crumbs, { label: 'Settings' }]} tile={tile}>
			<Overview>
				<h1>Project settings</h1>
				<form
					className="settings"
					onSubmit={async (event) => {
						event.preventDefault()
						try {
							await api(`/projects/${enc(project.slug)}`, 'PATCH', edits)
							await refresh()
							setEdits({})
							setState({ saved: true, error: '' })
						} catch (thrown) {
							setState({ saved: false, error: message(thrown) })
						}
					}}
				>
					<Field label="Name">
						<input
							required
							value={name}
							onChange={(e) => edit({ name: e.target.value })}
						/>
					</Field>
					<Field label="Description">
						<textarea
							value={description}
							onChange={(e) => edit({ description: e.target.value })}
						/>
					</Field>
					<ParentSelect
						value={parent}
						onChange={(next) => edit({ parent: next })}
						exclude={project.slug}
						disabled={hasSubProjects || project.slug === SHARED_SLUG}
					/>
					{hasSubProjects && (
						<p className="muted">
							This project has sub-projects, so it can't become one.
						</p>
					)}
					{state.error && <Notice tone="error">{state.error}</Notice>}
					<div className="row">
						<button type="submit" className="primary">
							Save settings
						</button>
						<span role="status" className="muted">
							{state.saved && 'Saved'}
						</span>
					</div>
				</form>
				{project.slug !== SHARED_SLUG && (
					<ArchiveProject project={project} parent={hasSubProjects} />
				)}
			</Overview>
		</Page>
	)
}

export function ArchivedPage({ tree }: { tree: Tree }) {
	const { project } = tree
	const [error, setError] = useState('')
	const data = useView(
		(copy) => archivedDocuments(copy, project.slug),
		`archived ${project.slug}`,
	)
	const { crumbs, tile } = usePlace(project.slug)
	return (
		<Page wide crumbs={[...crumbs, { label: 'Archived pages' }]} tile={tile}>
			<Overview>
				<h1>Archived pages</h1>
				{error && <Notice tone="error">{error}</Notice>}
				{data && !data.documents.length && (
					<p className="empty">Nothing is archived.</p>
				)}
				<ul className="entries archived-pages">
					{data?.documents.map((d) => (
						<li key={d.id}>
							<Link href={`/d/${d.id}`} className="entry">
								<span className="entry-text">
									<span className="entry-title">{d.title}</span>
								</span>
								<time className="entry-meta" dateTime={d.updated_at}>
									{shortDate(d.updated_at)}
								</time>
							</Link>
							<button
								type="button"
								aria-label={`Restore ${d.title}`}
								onClick={async () => {
									try {
										local.put(
											await api<Doc>(`/documents/${d.id}/restore`, 'POST'),
										)
										void refresh()
									} catch (thrown) {
										setError(message(thrown))
									}
								}}
							>
								Restore
							</button>
						</li>
					))}
				</ul>
				{data?.truncated && (
					<p className="muted">Showing the newest {LIST_MAX}.</p>
				)}
			</Overview>
		</Page>
	)
}
