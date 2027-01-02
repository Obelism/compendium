import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import type { Doc, Project, Tree } from './api'
import { BottomBar } from './BottomBar'
import { CollectionPage } from './collection/Page'
import { docFolder, folderChain } from './crumbs'
import { singular } from './collection/format'
import { NewProject } from './dialogs'
import { loadEditor } from './document/Body'
import { SaveNotices } from './document/Notices'
import { DocumentPage } from './document/Page'
import { saves } from './document/saves'
import { openNew, type Target } from './draft'
import { FolderPage } from './FolderPage'
import { GuidesPage } from './GuidesPage'
import { HomePage } from './HomePage'
import { InstanceSettingsPage } from './InstanceSettings'
import { usePhone } from './media'
import { ArchivedPage, ProjectPage, SettingsPage } from './ProjectPages'
import { startLive } from './live'
import { Following } from './live/Following'
import { local, useLocal, useMe, useView } from './local'
import { getDocument } from './local/views'
import { useProjects, useTree } from './projects'
import type { Place } from './ProjectTree'
import { navigate, useDraftKey, usePath } from './router'
import { Search } from './Search'
import { Shell } from './shell'
import { Sidebar } from './Sidebar'
import { Holding } from './Holding'
import { COLLAPSED, readStored, RECENT_PROJECT, writeStored } from './storage'
import { Page, Pending } from './TopBar'

function NotFound({ what = 'Page' }: { what?: string }) {
	return (
		<Page crumbs={[{ label: 'Not found' }]}>
			<h1>{what} not found</h1>
		</Page>
	)
}

// Where the open page sits: its project, folder and the tree rows above it
function locate(
	[root, second, third]: (string | undefined)[],
	slug: string | undefined,
	projects: Project[],
	doc: Doc | undefined,
	tree: Tree | undefined,
): Place & { folderId: string } {
	const onFolder = root === 'p' && second === 'f'
	let folderId: string | null | undefined
	if (onFolder) folderId = third
	else if (second === 'c') {
		folderId = tree?.collections.find((c) => c.id === third)?.folderId
	} else if (doc) folderId = docFolder(tree, doc)
	const chain = tree ? folderChain(tree, folderId ?? null) : []
	// A folder's own page does not have to open it
	if (onFolder) chain.pop()
	const parent = projects.find((p) => p.slug === slug)?.parent
	return {
		slug,
		folderId: folderId ?? '',
		collectionId: doc?.collection?.id,
		ancestors: slug
			? [
					...(parent ? [`p:${parent}`] : []),
					`p:${slug}`,
					...chain.map((f) => `f:${f.id}`),
				]
			: [],
	}
}

// The save session's page, without a render for every keystroke
function useSessionDoc(key: string | undefined) {
	const session = () => (key ? saves.get(key) : undefined)
	useSyncExternalStore(saves.subscribe, () => {
		const doc = session()?.state.doc
		return doc
			? `${doc.id} ${doc.project} ${doc.folderId} ${doc.collection?.id}`
			: ''
	})
	return { pageKey: session()?.key ?? key, held: session()?.state.doc }
}

export function App() {
	const path = usePath()
	const [, root, first, second, third] = path.split('/')
	const me = useMe()
	const synced = useLocal((state) => state.synced)
	const syncError = useLocal((state) => state.error)
	// Without a copy, only pages with text not saved can be shown
	const empty = useLocal((state) => !state.copy)
	const projects = useProjects()
	const draftKey = useDraftKey()
	const drafting = root === 'new'
	const { pageKey, held } = useSessionDoc(
		drafting ? draftKey : root === 'd' ? first : undefined,
	)
	// Set once the new page has been made
	const born = drafting ? saves.born.get(draftKey) : undefined
	const id = drafting ? born : root === 'd' ? first : undefined
	const doc = useView(
		(copy) => (id ? getDocument(copy, id) : undefined),
		`document ${id}`,
	)
	const shown = held ?? doc
	const slug = root === 'p' ? first : shown?.project || undefined
	const data = useTree(slug)
	const place = locate([root, second, third], slug, projects, shown, data)
	const phone = usePhone()

	const [searching, setSearching] = useState(false)
	const [creatingProject, setCreatingProject] = useState(false)
	const [collapsed, setCollapsed] = useState(
		() => readStored(COLLAPSED) === '1',
	)
	const collapse = (next: boolean) => {
		setCollapsed(next)
		writeStored(COLLAPSED, next ? '1' : '0')
		// The button that was used is gone, so focus moves to its counterpart
		requestAnimationFrame(() =>
			document
				.querySelector<HTMLElement>(
					next ? '[data-show-sidebar]' : '[data-hide-sidebar]',
				)
				?.focus(),
		)
	}

	useEffect(() => {
		// A failure shows where the editor is used
		void loadEditor().catch(() => {})
	}, [])
	useEffect(startLive, [])

	const main = useRef<HTMLElement>(null)
	const previous = useRef(path)
	useEffect(() => {
		if (previous.current === path) return
		const from = previous.current
		previous.current = path
		// The same page, which now has its address
		if (from === '/new' && path === `/d/${saves.born.get(draftKey)}`) return
		main.current?.scrollTo(0, 0)
		// After any dialog that led here has closed and returned focus
		const frame = requestAnimationFrame(() => {
			// A new page has focused its title
			if (path !== '/new') main.current?.focus({ preventScroll: true })
		})
		return () => cancelAnimationFrame(frame)
	}, [path])
	// Replaces /new, so going back skips the empty page
	useEffect(() => {
		if (born) navigate(`/d/${born}`, true, history.state)
	}, [born])
	useEffect(() => {
		if (slug && !empty) writeStored(RECENT_PROJECT, slug)
	}, [slug, empty])
	useEffect(() => {
		// A document page names the tab itself
		if (me && root !== 'd' && root !== 'new') {
			document.title = me.instance
		}
	}, [me, root])
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
				event.preventDefault()
				setSearching(true)
			}
		}
		addEventListener('keydown', onKey)
		return () => removeEventListener('keydown', onKey)
	}, [])

	// Mounts within the tap, so the input can take focus on iOS
	const search = () => flushSync(() => setSearching(true))
	const inCollection = root === 'p' && second === 'c'
	const collection = inCollection
		? data?.collections.find((c) => c.id === third)
		: undefined
	const target: Target = inCollection
		? { project: first, collectionId: third }
		: { project: slug, folderId: place.folderId }
	const newPage = () => openNew(target)
	const newLabel = collection
		? `New ${singular(collection.name) ?? 'row'}`
		: 'New page'
	const newProject = () => setCreatingProject(true)

	let page
	// One element for /new and /d/<id>, so making the page keeps the editor
	if (empty && !(pageKey && saves.get(pageKey))) {
		page = <Holding />
	} else if ((drafting || root === 'd') && pageKey) {
		page = <DocumentPage key={pageKey} page={pageKey} id={id} />
	} else if (root === 'p' && data) {
		if (!second) page = <ProjectPage key={slug} tree={data} />
		else if (second === 'c' && third) {
			page = (
				<CollectionPage
					key={third}
					project={data.project.slug}
					id={third}
					tree={data}
				/>
			)
		} else if (second === 'f' && third) {
			const folder = data.folders.find((f) => f.id === third)
			page = folder ? (
				<FolderPage key={third} tree={data} folder={folder} />
			) : synced ? (
				<NotFound what="Folder" />
			) : (
				<Pending error={syncError} retry={local.sync} />
			)
		} else if (second === 'settings') {
			page = <SettingsPage key={slug} tree={data} />
		} else if (second === 'archived') {
			page = <ArchivedPage key={slug} tree={data} />
		} else page = <NotFound />
	} else if (root === 'guides') {
		page = <GuidesPage key={first} topic={first} />
	} else if (root === 'settings') {
		page = <InstanceSettingsPage />
	} else if (root === 'p') {
		// It may be newer than what is held
		page = (
			<Pending
				error={synced ? `No project "${first}"` : syncError}
				retry={synced ? undefined : local.sync}
			/>
		)
	} else if (path === '/') {
		page = <HomePage onNewProject={newProject} />
	} else page = <NotFound />

	return (
		<Shell.Provider
			value={{ collapsed, expand: () => collapse(false), newPage, newLabel }}
		>
			<div className="app">
				<a className="skip" href="#content">
					Skip to content
				</a>
				{!phone && !collapsed && !empty && (
					<Sidebar
						place={place}
						onSearch={search}
						onNewProject={newProject}
						onCollapse={() => collapse(true)}
					/>
				)}
				<main id="content" className="page" tabIndex={-1} ref={main}>
					{page}
				</main>
				{!empty && (
					<BottomBar onSearch={search} onNew={newPage} newLabel={newLabel} />
				)}
				<SaveNotices />
				<Following />

				{searching && !empty && (
					<Search project={slug} onClose={() => setSearching(false)} />
				)}
				{creatingProject && !empty && (
					<NewProject onClose={() => setCreatingProject(false)} />
				)}
			</div>
		</Shell.Provider>
	)
}
