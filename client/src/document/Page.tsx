import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { api, message, OFFLINE, type Doc } from '../api'
import { docFolder, usePlace } from '../crumbs'
import { MoveDocument } from '../dialogs'
import { defaultProject } from '../draft'
import type { EditorHandle } from '../editor'
import { local, refresh, useCopy, useMe } from '../local'
import { usePhone } from '../media'
import { PlacePicker } from '../PlacePicker'
import { useProjects, useTree } from '../projects'
import { Properties } from '../Properties'
import { Pending, TopBar } from '../TopBar'
import { Notice } from '../ui'
import { Body } from './Body'
import { Conflict, Kept } from './Conflict'
import { History, who } from './History'
import { Margin } from './Margin'
import { MergedNote } from './Notices'
import { People } from '../live/People'
import { useLiveEditor } from '../live/useLiveEditor'
import { saves } from './saves'
import { titleOf, type Session, type State } from './store'
import { useOffline } from '../pwa/OfflineLabel'
import { Tags } from './Tags'
import { Title } from './Title'
import { useComposition, useDocument } from './useDocument'

function statusOf(
	{ phase, pending, invalid, draft, doc }: State,
	unnamed: boolean,
	// The device holds the text, and the server cannot be given it now
	held: boolean,
) {
	if (doc.archived_at && !pending) return ''
	if (held && (pending || phase === 'conflict')) return 'Saved on this device'
	if (phase === 'retrying') return 'Not saved, retrying'
	if (phase === 'failed' || phase === 'conflict') return 'Not saved'
	if (phase === 'saving') return 'Saving…'
	if (invalid) return 'Not saved'
	if (pending) return 'Saving…'
	if (!doc.id) return ''
	return draft.title.trim() || unnamed ? 'Saved' : 'Not saved'
}

const edited = (iso: string) => {
	const date = new Date(iso)
	return date.toDateString() === new Date().toDateString()
		? date.toLocaleTimeString(undefined, { timeStyle: 'short' })
		: date.toLocaleDateString(undefined, { dateStyle: 'medium' })
}

// Phones have no margin to show the history in
function LastEdit({ doc }: { doc: Doc }) {
	const me = useMe()
	const held = useCopy(
		(copy) => copy.documents.get(doc.id),
		`document ${doc.id}`,
	)
	// Only the copy knows whether it was an agent
	const known = held && held.version >= doc.version ? held : undefined
	return (
		<span className="muted">
			{known
				? `Edited by ${who({ author: known.updated_by, source: known.source }, me?.user)}, ${edited(known.updated_at)}`
				: `Edited ${edited(doc.updated_at)}`}
		</span>
	)
}

// Fills in what the address of a new page only names
function useNewPlace(session: Session, { doc }: State) {
	const projects = useProjects()
	const tree = useTree(doc.project || undefined)
	useEffect(() => {
		if (session.id || !projects.length) return
		if (projects.some((p) => p.slug === doc.project)) return
		const project = defaultProject(projects)
		if (project) void session.moveTo({ project, folderId: null })
	}, [session, projects, doc.project])
	useEffect(() => {
		if (session.id || tree?.project.slug !== doc.project) return
		if (doc.folderId && !tree.folders.some((f) => f.id === doc.folderId)) {
			void session.moveTo({ project: doc.project, folderId: null })
		}
		const found = tree.collections.find((c) => c.id === doc.collection?.id)
		if (found) {
			const { id, name, fields } = found
			session.describe({ id, name, fields })
		}
	}, [session, tree, doc])
}

function Loaded({ session, state }: { session: Session; state: State }) {
	const { doc, draft, phase, error, invalid, kept, merged, unmoved } = state
	// This visit made, or is making, the page
	const [isNew] = useState(() => !session.id)
	useNewPlace(session, state)
	const me = useMe()
	const archived = !!doc.archived_at
	// Typed by someone else, which is not to be added to
	const readOnly = archived || session.heldFrom(me?.user)
	const [editor, setEditor] = useState<EditorHandle | null>(null)
	const [writing, setWriting] = useState(false)
	const [dialog, setDialog] = useState<'move' | 'history'>()
	const [version, setVersion] = useState<number>()
	const [failure, setFailure] = useState('')
	const [copied, setCopied] = useState('')
	const phone = usePhone()
	const composition = useComposition(session)
	useLiveEditor(editor, doc.id)
	const tree = useTree(doc.project)
	const folderId = docFolder(tree, doc) ?? null
	const { crumbs, tile } = usePlace(doc.project, tree, folderId)
	const title = titleOf(session)
	// Where the cursor goes once the editor has loaded
	const toBody = useRef<number>(null)
	const plain = useRef<HTMLTextAreaElement>(null)
	const folder = tree?.folders.find((f) => f.id === folderId)
	const picker = isNew && !doc.collection && (
		<PlacePicker
			place={{ project: doc.project, folderId }}
			made={!!doc.id}
			onPick={(place) => void session.moveTo(place)}
		/>
	)
	// The picker stands where the folders do
	const places = picker
		? [
				...crumbs.filter((crumb) => !crumb.folder),
				// Phones have the picker under the title, and go back to the
				// project when there is no folder
				...(phone && !folder
					? []
					: [
							{
								label: folder?.name ?? 'No folder',
								href: folder
									? `/p/${doc.project}/f/${folder.id}`
									: `/p/${doc.project}`,
								node: phone ? undefined : picker,
							},
						]),
			]
		: crumbs

	useEffect(() => {
		if (me) document.title = `${title} · ${me.instance}`
	}, [title, me])

	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key === 's') {
				event.preventDefault()
				void session.flush()
			}
		}
		addEventListener('keydown', onKey)
		return () => removeEventListener('keydown', onKey)
	}, [session])

	const saveThen = async (action: () => unknown) => {
		setFailure('')
		if (!(await session.flush())) {
			setFailure(
				navigator.onLine
					? 'Your changes are not saved yet, so nothing was done.'
					: OFFLINE,
			)
			return
		}
		try {
			await action()
		} catch (thrown) {
			setFailure(message(thrown))
		}
	}

	const openHistory = (selected?: number) =>
		void session.flush().then(() => {
			setVersion(selected)
			setDialog('history')
		})

	const setArchived = (archived: boolean) =>
		saveThen(async () => {
			const action = archived ? 'archive' : 'restore'
			const next = await api<Doc>(`/documents/${doc.id}/${action}`, 'POST')
			local.put(next)
			session.receive(next)
			void refresh()
		})

	const copyLink = async () => {
		const url = `${location.origin}/d/${doc.id}`
		try {
			await navigator.clipboard.writeText(url)
			setCopied('Link copied')
		} catch {
			setCopied(url)
		}
		setTimeout(() => setCopied(''), 6000)
	}

	const focusBody = (atEnd: boolean) => {
		const view = editor?.view
		if (readOnly) return
		if (view) {
			const anchor = atEnd ? view.state.doc.length : 0
			view.dispatch({ selection: { anchor } })
			view.focus()
			return
		}
		const field = plain.current
		if (!field) {
			toBody.current = 0
			return
		}
		const at = atEnd ? field.value.length : 0
		field.focus()
		field.setSelectionRange(at, at)
	}

	useEffect(() => {
		const view = editor?.view
		if (!view || toBody.current === null) return
		const anchor = Math.min(toBody.current, view.state.doc.length)
		toBody.current = null
		view.dispatch({ selection: { anchor } })
		view.focus()
	}, [editor])

	// So that a reload finds the page if it was made meanwhile
	useEffect(() => {
		if (session.id || !state.pending) return
		history.replaceState({ ...history.state, made: session.pageId }, '')
	}, [session, state.pending])

	const focusedOnPhone = phone && writing && !readOnly
	const offline = useOffline()
	const onDevice = useSyncExternalStore(saves.subscribe, () => session.onDevice)
	const saving = statusOf(
		state,
		session.unnamed,
		onDevice && (offline || session.troubled),
	)
	// Beside the top bar's "Offline", nothing is being saved
	const status =
		offline && (saving === 'Saving…' || saving === 'Not saved, retrying')
			? 'Not saved yet'
			: saving

	return (
		<>
			<TopBar
				crumbs={[
					...places,
					...(doc.collection
						? [
								{
									label: doc.collection.name,
									href: `/p/${doc.project}/c/${doc.collection.id}`,
								},
							]
						: []),
					{ label: title },
				]}
				tile={tile}
				actions={
					<>
						<span className="save-status" role="status">
							{status}
						</span>
						{doc.id && <People page={doc.id} />}
						{focusedOnPhone && (
							<button
								type="button"
								className="primary"
								// Keeps the button from vanishing before the click lands
								onPointerDown={(event) => event.preventDefault()}
								onClick={() => editor?.blur()}
							>
								Done
							</button>
						)}
					</>
				}
				menu={
					focusedOnPhone || !doc.id
						? undefined
						: [
								{
									label: 'Move',
									onSelect: () => void saveThen(() => setDialog('move')),
								},
								{
									label: 'History',
									onSelect: () => openHistory(),
								},
								archived
									? { label: 'Restore', onSelect: () => setArchived(false) }
									: { label: 'Archive', onSelect: () => setArchived(true) },
								{ label: 'Copy link', onSelect: copyLink },
							]
				}
			/>

			<div className="content document">
				<div className="document-column" {...composition}>
					{phase === 'conflict' && <Conflict session={session} />}
					{archived && (
						<Notice tone="warn">
							This document is archived.{' '}
							<button type="button" onClick={() => setArchived(false)}>
								Restore
							</button>
						</Notice>
					)}
					{phase === 'failed' && <Notice tone="error">{error}</Notice>}
					{unmoved && (
						<Notice tone="error">The page was not moved: {unmoved}</Notice>
					)}
					{invalid && !invalid.properties && (
						<Notice tone="error">{invalid.message}</Notice>
					)}
					{failure && <Notice tone="error">{failure}</Notice>}
					{kept && <Kept text={kept} session={session} />}

					<header className="document-head">
						<h1 className="sr-only">{title}</h1>
						<Title
							autoFocus={isNew}
							value={draft.title}
							readOnly={readOnly}
							onChange={(next) => session.edit({ title: next })}
							onEnter={() => focusBody(false)}
							onBlur={() => session.revertTitle()}
						/>
						<div className="document-meta">
							{phone && picker}
							<Tags
								tags={draft.tags}
								readOnly={readOnly}
								onChange={(tags) => session.edit({ tags })}
							/>
							{phone && doc.id && <LastEdit doc={doc} />}
						</div>
					</header>

					{doc.collection && (
						<fieldset
							className="document-properties"
							aria-label="Properties"
							disabled={readOnly}
						>
							<Properties
								fields={doc.collection.fields}
								values={draft.properties}
								onChange={(properties) => session.edit({ properties })}
								project={doc.project}
								titles={doc.related}
							/>
							{invalid?.properties && (
								<Notice tone="error">{invalid.message}</Notice>
							)}
						</fieldset>
					)}

					<Body
						id={doc.id}
						project={doc.project}
						value={draft.body}
						readOnly={readOnly}
						editor={editor}
						onEditor={setEditor}
						onChange={(body) => session.edit({ body })}
						onFocusChange={setWriting}
						plain={
							isNew
								? { ref: plain, onHandOver: (at) => (toBody.current = at) }
								: undefined
						}
					/>
					<div
						className="document-tail"
						aria-hidden="true"
						onMouseDown={(event) => {
							event.preventDefault()
							focusBody(true)
						}}
					/>
				</div>
				{doc.id && (
					<Margin state={state} editor={editor} onHistory={openHistory} />
				)}
			</div>

			<div className="toasts" role="status">
				<MergedNote merged={merged} />
				{copied && <div className="toast">{copied}</div>}
			</div>

			{dialog === 'history' && (
				<History
					session={session}
					initialVersion={version}
					onClose={() => setDialog(undefined)}
				/>
			)}
			{dialog === 'move' && tree && (
				<MoveDocument
					tree={tree}
					doc={doc}
					onClose={() => setDialog(undefined)}
				/>
			)}
		</>
	)
}

export function DocumentPage({ page, id }: { page: string; id?: string }) {
	const { session, state, error } = useDocument(page, id)
	return session ? (
		<Loaded session={session} state={state} />
	) : (
		<Pending error={error} />
	)
}
