import { useEffect, useState, type ReactNode } from 'react'
import { SHARED_SLUG } from '../../src/service/shared'
import type { Folder, Project, Tree } from './api'
import { FolderTile, Icon, ProjectTile, Tile } from './icons'
import { useProjects, useTree } from './projects'
import { Link } from './router'
import { readStored, writeStored } from './storage'

/** Where the user is, as far as the tree cares */
export type Place = {
	/** Project of the open page */
	slug?: string
	/** Rows that have to be open to show it */
	ancestors: string[]
	/** Collection holding the open document */
	collectionId?: string
}

const STORAGE = 'tree-expanded'

const stored = (): string[] => {
	try {
		const ids: unknown = JSON.parse(readStored(STORAGE) ?? '[]')
		return Array.isArray(ids) ? ids : []
	} catch {
		return []
	}
}

type Expansion = {
	expanded: Set<string>
	toggle: (id: string) => void
}

function Row({
	level,
	id,
	name,
	href,
	tile,
	shared,
	current,
	children,
}: {
	level: number
	/** Set when the row can be expanded */
	id?: string
	name: string
	href: string
	tile: ReactNode
	shared: Shared
	current?: boolean
	children?: ReactNode
}) {
	const open = !!id && shared.expansion.expanded.has(id)
	return (
		<li>
			<div className={`tree-row level-${Math.min(level, 6)}`}>
				{id ? (
					<button
						type="button"
						className="chevron"
						aria-expanded={open}
						aria-label={`Contents of ${name}`}
						onClick={() => shared.expansion.toggle(id)}
					>
						<Icon name={open ? 'down' : 'right'} size={14} />
					</button>
				) : (
					<span className="chevron" />
				)}
				<Link
					href={href}
					title={name}
					aria-current={current ? 'true' : undefined}
				>
					{tile}
					<span className="tree-name">{name}</span>
				</Link>
			</div>
			{open && children}
		</li>
	)
}

function Contents({
	tree,
	parent,
	level,
	shared,
}: {
	tree: Tree
	parent: string | null
	level: number
	shared: Shared
}) {
	const slug = tree.project.slug
	const hasChildren = (folder: Folder) =>
		tree.folders.some((f) => f.parentId === folder.id) ||
		tree.collections.some((c) => c.folderId === folder.id) ||
		tree.documents.some((d) => d.folderId === folder.id)
	return (
		<>
			{tree.folders
				.filter((f) => f.parentId === parent)
				.map((folder) => (
					<Row
						key={folder.id}
						level={level}
						id={hasChildren(folder) ? `f:${folder.id}` : undefined}
						name={folder.name}
						href={`/p/${slug}/f/${folder.id}`}
						tile={<FolderTile folder={folder} />}
						shared={shared}
					>
						<ul>
							<Contents
								tree={tree}
								parent={folder.id}
								level={level + 1}
								shared={shared}
							/>
						</ul>
					</Row>
				))}
			{tree.collections
				.filter((c) => c.folderId === parent)
				.map((c) => (
					<Row
						key={c.id}
						level={level}
						name={c.name}
						href={`/p/${slug}/c/${c.id}`}
						tile={<Tile icon="collection" tint="plain" />}
						shared={shared}
						current={shared.place.collectionId === c.id}
					/>
				))}
			{tree.documents
				.filter((d) => d.folderId === parent)
				.map((d) => (
					<Row
						key={d.id}
						level={level}
						name={d.title}
						href={`/d/${d.id}`}
						tile={<Tile icon="document" tint="plain" />}
						shared={shared}
					/>
				))}
		</>
	)
}

type Shared = {
	projects: Project[]
	expansion: Expansion
	place: Place
}

const isOpenPath = (project: Project, projects: Project[], slug?: string) =>
	project.slug === slug ||
	projects.some((p) => p.slug === slug && p.parent === project.slug)

const visible = (projects: Project[], parent: string | null, slug?: string) =>
	projects.filter(
		(p) =>
			p.parent === parent &&
			(p.status !== 'archived' || isOpenPath(p, projects, slug)),
	)

function Branch({
	project,
	level,
	shared,
}: {
	project: Project
	level: number
	shared: Shared
}) {
	const { projects, place } = shared
	const tree = useTree(project.slug)
	const note = `tree-note level-${Math.min(level, 6)}`
	const subProjects = visible(projects, project.slug, place.slug)
	const empty =
		tree &&
		!subProjects.length &&
		!tree.folders.length &&
		!tree.collections.length &&
		!tree.documents.length
	return (
		<ul>
			{tree && (
				<Contents tree={tree} parent={null} level={level} shared={shared} />
			)}
			{subProjects.map((p) => (
				<ProjectRow key={p.slug} project={p} level={level} shared={shared} />
			))}
			{empty && <li className={note}>Nothing here yet.</li>}
		</ul>
	)
}

function ProjectRow({
	project,
	level,
	shared,
}: {
	project: Project
	level: number
	shared: Shared
}) {
	return (
		<Row
			level={level}
			id={`p:${project.slug}`}
			name={project.name}
			href={`/p/${project.slug}`}
			tile={<ProjectTile name={project.name} />}
			shared={shared}
		>
			<Branch project={project} level={level + 1} shared={shared} />
		</Row>
	)
}

export function ProjectTree({ place }: { place: Place }) {
	const projects = useProjects()
	const [expanded, setExpanded] = useState(() => new Set(stored()))
	useEffect(() => {
		writeStored(STORAGE, JSON.stringify([...expanded]))
	}, [expanded])

	const ancestors = place.ancestors.join(' ')
	useEffect(() => {
		if (!ancestors) return
		setExpanded((now) => new Set([...now, ...ancestors.split(' ')]))
	}, [ancestors])

	const toggle = (id: string) =>
		setExpanded((now) => {
			const next = new Set(now)
			if (!next.delete(id)) next.add(id)
			return next
		})
	const shared = { projects, expansion: { expanded, toggle }, place }
	const top = visible(projects, null, place.slug).sort(
		(a, b) => Number(a.slug === SHARED_SLUG) - Number(b.slug === SHARED_SLUG),
	)
	return (
		<ul className="tree">
			{top.map((project) => (
				<ProjectRow
					key={project.slug}
					project={project}
					level={0}
					shared={shared}
				/>
			))}
		</ul>
	)
}
