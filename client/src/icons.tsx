import type { Folder } from './api'

export const ICONS = {
	home: 'M3.5 9 10 3.5 16.5 9v7.5h-13zM8 16.5v-5h4v5',
	search: 'M9 3.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM13.2 13.2 17 17',
	sidebar: 'M3.5 4.5h13v11h-13zM8 4.5v11',
	plus: 'M10 4.5v11M4.5 10h11',
	close: 'm6 6 8 8M14 6l-8 8',
	more: 'M4.5 10h.01M10 10h.01M15.5 10h.01',
	back: 'm11.5 6.5-3.5 3.5 3.5 3.5',
	right: 'm8.5 6.5 3.5 3.5-3.5 3.5',
	down: 'm6.5 8.5 3.5 3.5 3.5-3.5',
	up: 'm6.5 11.5 3.5-3.5 3.5 3.5',
	document: 'M5.5 3.5h6l3 3v10h-9zM8 10h4M8 13h4',
	collection: 'M3.5 4.5h13v11h-13zM3.5 8.5h13M8.5 8.5v7',
	folder: 'M3.5 5h4.5l1.5 2h7v8.5h-13z',
	flag: 'M5.5 17V3.5M5.5 4.5h9l-2 3 2 3h-9',
	flask:
		'M8 3.5h4M8.75 3.5V8L4.5 15.5a.8.8 0 0 0 .7 1.2h9.6a.8.8 0 0 0 .7-1.2L11.25 8V3.5M6.5 12.5h7',
	pen: 'm4 16 .8-3.2L13 4.6a1.4 1.4 0 0 1 2 0l.4.4a1.4 1.4 0 0 1 0 2L7.2 15.2z',
	layers:
		'm10 3.5 6.5 3.5-6.5 3.5L3.5 7zM3.5 10.5 10 14l6.5-3.5M3.5 13.5 10 17l6.5-3.5',
	filter: 'M4 6h12M6.5 10h7M8.5 14h3',
	sort: 'M7 16V4.5M4.5 7 7 4.5 9.5 7M13 4v11.5M10.5 13l2.5 2.5 2.5-2.5',
	check: 'm4.5 10.5 3.5 3.5 7.5-8',
	ops: 'M3.5 4h13v5h-13zM3.5 11h13v5h-13zM6.5 6.5h.01M6.5 13.5h.01',
	list: 'M8 5.5h8M8 10h8M8 14.5h8M4 5.5h.01M4 10h.01M4 14.5h.01',
	checklist:
		'M5.5 4h9A1.5 1.5 0 0 1 16 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 4 14.5v-9A1.5 1.5 0 0 1 5.5 4zM7 10l2.2 2.2L13.5 8',
	link: 'M8.5 11.5a3 3 0 0 0 4.2 0l2.8-2.8a3 3 0 0 0-4.2-4.2l-.8.8M11.5 8.5a3 3 0 0 0-4.2 0l-2.8 2.8a3 3 0 0 0 4.2 4.2l.8-.8',
	code: 'm7 6-4 4 4 4M13 6l4 4-4 4',
	agent:
		'M4.5 7.5h11v8h-11zM10 7.5v-3M7.75 11.5h.01M12.25 11.5h.01M10 4.25h.01',
	undo: 'M7 5 3.5 8.5 7 12M3.5 8.5H12a4 4 0 0 1 0 8H9',
}

export type IconName = keyof typeof ICONS

export function Icon({ name, size = 18 }: { name: IconName; size?: number }) {
	return (
		<svg
			className="icon"
			width={size}
			height={size}
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			strokeWidth="1.5"
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
		>
			<path d={ICONS[name]} />
		</svg>
	)
}

export function Mark() {
	return (
		<svg
			className="mark icon"
			viewBox="2 2 20 20"
			fill="currentColor"
			aria-hidden="true"
		>
			<rect x="10" y="2" width="4" height="20" />
			<rect x="2" y="10" width="20" height="4" />
			<circle cx="6" cy="6" r="2.6" />
			<circle cx="18" cy="6" r="2.6" />
			<circle cx="6" cy="18" r="2.6" />
			<circle cx="18" cy="18" r="2.6" />
		</svg>
	)
}

export type Tint = 'coral' | 'butter' | 'lilac' | 'sky' | 'mint'

export type TileSize = 'small' | 'medium' | 'large'

const PLACES = new Map<string, { tint: Tint; icon: IconName }>([
	['strategy', { tint: 'coral', icon: 'flag' }],
	['research', { tint: 'butter', icon: 'flask' }],
	['design', { tint: 'lilac', icon: 'pen' }],
	['architecture', { tint: 'sky', icon: 'layers' }],
	['operations', { tint: 'mint', icon: 'ops' }],
])

export const placeNamed = (name: string) => PLACES.get(name.toLowerCase())

const place = (folder: Folder | undefined) =>
	folder && !folder.parentId ? placeNamed(folder.name) : undefined

/** The tile of a starter folder, by its name */
export function PlaceTile({ name }: { name: string }) {
	const known = placeNamed(name)
	return known && <Tile icon={known.icon} tint={known.tint} />
}

const ICON_SIZE = { small: 14, medium: 14, large: 19 }

export function Tile({
	icon,
	tint,
	size = 'medium',
}: {
	icon: IconName
	tint?: Tint | 'plain'
	size?: TileSize
}) {
	return (
		<span className={`tile ${tint ?? ''} ${size}`} aria-hidden="true">
			<Icon name={icon} size={ICON_SIZE[size]} />
		</span>
	)
}

export function FolderTile({
	folder,
	size,
}: {
	folder: Folder
	size?: TileSize
}) {
	const known = place(folder)
	return <Tile icon={known?.icon ?? 'folder'} tint={known?.tint} size={size} />
}

export function PageTile({
	folder,
	collection,
}: {
	folder: string | null
	collection: string | null
}) {
	const known = folder ? placeNamed(folder.split('/')[0] ?? '') : undefined
	const fallback = collection ? 'collection' : folder ? 'folder' : 'document'
	return <Tile icon={known?.icon ?? fallback} tint={known?.tint} size="large" />
}

export function ProjectTile({
	name,
	size = 'medium',
}: {
	name: string
	size?: TileSize
}) {
	return (
		<span className={`tile ${size}`} aria-hidden="true">
			{[...name.trim()][0]?.toUpperCase()}
		</span>
	)
}
