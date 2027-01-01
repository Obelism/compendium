import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import type { Folder, Project } from './api'
import type { Place } from './document/store'
import { FolderTile, Icon, ProjectTile, Tile } from './icons'
import { useProjects, useTree } from './projects'

// Above this many entries they can be filtered
const FILTER_FROM = 10

function nested<T>(
	items: T[],
	idOf: (item: T) => string,
	parentOf: (item: T) => string | null,
	parent: string | null = null,
	depth = 0,
): { item: T; depth: number }[] {
	return items
		.filter((item) => parentOf(item) === parent)
		.flatMap((item) => [
			{ item, depth },
			...nested(items, idOf, parentOf, idOf(item), depth + 1),
		])
}

export function PlacePicker({
	place,
	made,
	onPick,
}: {
	place: Place
	/** Once the page exists, choosing a project only shows its folders */
	made: boolean
	onPick: (place: Place) => void
}) {
	const [open, setOpen] = useState(false)
	const [browsed, setBrowsed] = useState<string>()
	const [filter, setFilter] = useState('')
	const root = useRef<HTMLDivElement>(null)
	const button = useRef<HTMLButtonElement>(null)
	const panel = useRef<HTMLDivElement>(null)
	const id = useId()
	const slug = browsed ?? place.project
	const projects = useProjects()
	const own = useTree(place.project || undefined)
	const other = useTree(open && slug !== place.project ? slug : undefined)
	// Loaded already, so the current folder can take focus on opening
	const tree = slug === place.project ? own : other
	const current =
		own?.folders.find((f) => f.id === place.folderId)?.name ?? 'No folder'

	const folders = nested<Folder>(
		tree?.folders ?? [],
		(f) => f.id,
		(f) => f.parentId,
	)
	const places = nested<Project>(
		projects.filter((p) => p.status === 'active' || p.slug === place.project),
		(p) => p.slug,
		(p) => p.parent,
	)
	const many = folders.length + places.length > FILTER_FROM
	const wanted = filter.trim().toLowerCase()
	const match = ({ item }: { item: { name: string } }) =>
		item.name.toLowerCase().includes(wanted)

	const options = () => [
		...(panel.current?.querySelectorAll<HTMLElement>('input, button') ?? []),
	]
	useEffect(() => {
		if (!open) return
		const first =
			panel.current?.querySelector<HTMLElement>('input') ??
			panel.current?.querySelector<HTMLElement>('[aria-current]') ??
			options()[0]
		first?.focus()
		const outside = (event: PointerEvent) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false)
		}
		addEventListener('pointerdown', outside)
		return () => removeEventListener('pointerdown', outside)
		// The filter appears once the folders have loaded
	}, [open, many])

	const toggle = () => {
		setBrowsed(undefined)
		setFilter('')
		setOpen(!open)
	}
	const close = () => {
		setOpen(false)
		button.current?.focus()
	}
	const choose = (folderId: string | null) => {
		close()
		if (slug !== place.project || folderId !== place.folderId) {
			onPick({ project: slug, folderId })
		}
	}
	const browse = (project: string) => {
		setFilter('')
		setBrowsed(project)
		if (made || project === place.project) return
		setBrowsed(undefined)
		onPick({ project, folderId: null })
	}

	const onKeyDown = (event: KeyboardEvent) => {
		if (!open) return
		if (event.key === 'Escape') {
			event.preventDefault()
			close()
			return
		}
		const all = options()
		const at = all.indexOf(document.activeElement as HTMLElement)
		const typing = event.target instanceof HTMLInputElement
		const next = {
			ArrowDown: (at + 1) % all.length,
			ArrowUp: (at - 1 + all.length) % all.length,
			...(!typing && { Home: 0, End: all.length - 1 }),
		}[event.key]
		if (next === undefined) return
		event.preventDefault()
		all[next]?.focus()
	}

	const here = (folderId: string | null) =>
		slug === place.project && folderId === place.folderId ? 'true' : undefined

	return (
		<div
			className="place-picker"
			ref={root}
			onKeyDown={onKeyDown}
			onBlur={(event) => {
				// Safari gives a clicked button no focus, which is not leaving
				const to = event.relatedTarget
				if (to && !root.current?.contains(to)) setOpen(false)
			}}
		>
			<button
				ref={button}
				type="button"
				className="place-button"
				aria-haspopup="dialog"
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				aria-label={`Folder: ${current}`}
				onClick={toggle}
			>
				<span>{current}</span>
				<Icon name="down" size={13} />
			</button>
			{open && (
				<div
					ref={panel}
					id={id}
					className="menu-list place-list"
					role="dialog"
					aria-label="Where the page goes"
				>
					{many && (
						<input
							type="search"
							aria-label="Filter folders and projects"
							placeholder="Filter"
							value={filter}
							onChange={(event) => setFilter(event.target.value)}
						/>
					)}
					<h2 id={`${id}-folders`}>
						Folders in {projects.find((p) => p.slug === slug)?.name ?? slug}
					</h2>
					<ul aria-labelledby={`${id}-folders`}>
						{'no folder'.includes(wanted) && (
							<li>
								<button
									type="button"
									className="quiet"
									aria-current={here(null)}
									onClick={() => choose(null)}
								>
									<Tile icon="document" tint="plain" />
									<span>No folder</span>
								</button>
							</li>
						)}
						{folders.filter(match).map(({ item, depth }) => (
							<li key={item.id}>
								<button
									type="button"
									className={`quiet depth-${wanted ? 0 : Math.min(depth, 4)}`}
									aria-current={here(item.id)}
									onClick={() => choose(item.id)}
								>
									<FolderTile folder={item} />
									<span>{item.name}</span>
								</button>
							</li>
						))}
					</ul>
					<h2 id={`${id}-projects`}>Projects</h2>
					<ul aria-labelledby={`${id}-projects`}>
						{places.filter(match).map(({ item, depth }) => (
							<li key={item.slug}>
								<button
									type="button"
									className={`quiet depth-${wanted ? 0 : depth}`}
									aria-pressed={item.slug === slug}
									onClick={() => browse(item.slug)}
								>
									<ProjectTile name={item.name} />
									<span>{item.name}</span>
									{item.slug === slug && <Icon name="check" size={15} />}
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	)
}
