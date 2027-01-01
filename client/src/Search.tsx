import {
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
	type KeyboardEvent,
	type MouseEvent,
} from 'react'
import { highlight } from './highlight'
import { useView } from './local'
import { search } from './local/search'
import { recentDocuments } from './local/views'
import { Icon, PageTile } from './icons'
import { useProjects } from './projects'
import { navigate } from './router'
import './search.css'

type Page = {
	id: string
	title: string
	project: string
	folder: string | null
	collection: string | null
	snippet?: string
}

const href = (page: Page) => `/d/${page.id}`

function Hit({
	page,
	project,
	query,
	selected,
	onHover,
	onOpen,
}: {
	page: Page
	project: string
	query: string
	selected: boolean
	onHover: () => void
	onOpen: () => void
}) {
	const segments = page.folder?.split('/') ?? []
	return (
		<li role="presentation">
			<a
				id={`hit-${page.id}`}
				className="hit"
				role="option"
				tabIndex={-1}
				href={href(page)}
				aria-selected={selected}
				onMouseMove={onHover}
				onClick={(event) => {
					if (event.metaKey || event.ctrlKey || event.shiftKey) return
					event.preventDefault()
					onOpen()
				}}
			>
				<PageTile folder={page.folder} collection={page.collection} />
				<span className="hit-title">{page.title}</span>
				<span className="hit-where">
					{[project, ...segments, page.collection].filter(Boolean).join(' / ')}
				</span>
				{page.snippet && (
					<span className="hit-snippet">
						{highlight(page.snippet, query).map((part, index) =>
							part.match ? <mark key={index}>{part.text}</mark> : part.text,
						)}
					</span>
				)}
			</a>
		</li>
	)
}

export function Search({
	project,
	onClose,
}: {
	project?: string
	onClose: () => void
}) {
	const [text, setText] = useState('')
	const [scoped, setScoped] = useState(false)
	const [active, setActive] = useState<string>()
	const dialog = useRef<HTMLDialogElement>(null)
	const input = useRef<HTMLInputElement>(null)
	const list = useRef<HTMLDivElement>(null)
	const pressed = useRef<EventTarget>(null)

	// Layout effect: iOS only opens the keyboard for focus within the tap
	useLayoutEffect(() => {
		const element = dialog.current
		const opener = document.activeElement as HTMLElement | null
		element?.showModal()
		const field = input.current
		field?.focus()
		return () => {
			// The phone's bottom bar, often the opener, is hidden while an input has focus
			field?.blur()
			element?.close()
			opener?.focus()
		}
	}, [])

	const typed = text.trim()

	const within = scoped ? project : undefined
	const results = useView(
		(copy) => (typed ? search(copy, typed, { project: within }) : undefined),
		`search ${within} ${typed}`,
	)
	const recent = useView((copy) => recentDocuments(copy, 6), 'recent 6')

	const pages: Page[] = results?.results ?? recent ?? []
	// By id, so a sync that moves pages doesn't change what Enter opens
	const position = Math.max(
		0,
		pages.findIndex((page) => page.id === active),
	)
	const current = pages[position]
	const count = results?.results.length
	const total = !count
		? ''
		: `${count}${results?.truncated ? '+' : ''} ${count === 1 ? 'page' : 'pages'}`
	const none = count === 0

	useEffect(() => {
		list.current?.scrollTo(0, 0)
	}, [typed, within])

	const projects = useProjects()
	const projectName = (slug: string) =>
		projects.find((p) => p.slug === slug)?.name ?? slug

	const change = (value: string) => {
		setText(value)
		setActive(undefined)
	}

	const choose = (value: boolean) => {
		setScoped(value)
		setActive(undefined)
	}

	const open = (page: Page) => {
		onClose()
		navigate(href(page))
	}

	const onInputKey = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return
		if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
			event.preventDefault()
			if (!pages.length) return
			const step = event.key === 'ArrowDown' ? 1 : -1
			const next = pages[(position + step + pages.length) % pages.length]
			setActive(next?.id)
			document
				.getElementById(`hit-${next?.id}`)
				?.scrollIntoView({ block: 'nearest' })
		} else if (event.key === 'Enter') {
			event.preventDefault()
			if (!current) return
			if (event.metaKey || event.ctrlKey) {
				window.open(href(current), '_blank', 'noopener')
			} else open(current)
		}
	}

	const onDialogKey = (event: KeyboardEvent) => {
		const shortcut =
			(event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k'
		if (event.key !== 'Escape' && !shortcut) return
		if (event.nativeEvent.isComposing) return
		event.preventDefault()
		// App's ⌘K listener would reopen it
		event.stopPropagation()
		const field = input.current
		const unselected =
			field &&
			field.value &&
			(field.selectionStart !== 0 || field.selectionEnd !== field.value.length)
		if (shortcut && unselected) {
			field.focus()
			field.select()
		} else onClose()
	}

	// Focus stays in the input, but the list's scrollbar must stay draggable
	const keepFocus = (event: MouseEvent) => {
		if (event.target !== input.current && event.target !== list.current) {
			event.preventDefault()
		}
	}

	const scopes = project
		? [
				{ value: false, label: 'Everywhere' },
				{ value: true, label: projectName(project) },
			]
		: []

	return (
		<dialog
			ref={dialog}
			className="search"
			aria-label="Search"
			onKeyDown={onDialogKey}
			onMouseDown={keepFocus}
			onCancel={(event) => {
				event.preventDefault()
				onClose()
			}}
			// Browsers may close it despite preventDefault
			onClose={(event) => !event.currentTarget.open && onClose()}
			onPointerDown={(event) => (pressed.current = event.target)}
			// Not a drag from inside that ends on the backdrop
			onClick={(event) =>
				event.target === dialog.current &&
				pressed.current === dialog.current &&
				onClose()
			}
		>
			<div className="search-head">
				<div className="search-field">
					<Icon name="search" />
					<input
						ref={input}
						type="search"
						role="combobox"
						aria-label="Search all pages"
						aria-autocomplete="list"
						aria-expanded={pages.length > 0}
						aria-controls="search-results"
						aria-activedescendant={current && `hit-${current.id}`}
						enterKeyHint="search"
						autoComplete="off"
						autoCorrect="off"
						spellCheck={false}
						placeholder="Search pages…"
						maxLength={500}
						value={text}
						onChange={(event) => change(event.target.value)}
						onKeyDown={onInputKey}
					/>
					{text && (
						<button
							type="button"
							className="quiet search-clear"
							aria-label="Clear search"
							onClick={() => {
								change('')
								input.current?.focus()
							}}
						>
							<Icon name="close" />
						</button>
					)}
					<kbd className="search-esc" aria-hidden="true">
						Esc
					</kbd>
				</div>
				<button type="button" className="quiet search-cancel" onClick={onClose}>
					Cancel
				</button>
			</div>

			<div className="search-panel">
				{project && (
					<fieldset
						className="search-scope"
						aria-describedby="search-scope-hint"
					>
						<legend className="sr-only">Search in</legend>
						{scopes.map((scope) => (
							<label
								key={String(scope.value)}
								title={
									scope.value
										? 'This project, its family and Shared'
										: undefined
								}
								// A pointer choice leaves focus (and the phone keyboard) alone
								onClick={(event) => {
									if (event.target !== event.currentTarget) return
									event.preventDefault()
									choose(scope.value)
									input.current?.focus()
								}}
							>
								<input
									type="radio"
									name="search-scope"
									checked={scoped === scope.value}
									onChange={() => choose(scope.value)}
								/>
								{scope.label}
							</label>
						))}
						<span id="search-scope-hint" className="sr-only">
							Searching a project includes its family and Shared.
						</span>
					</fieldset>
				)}

				<div className="search-list" ref={list}>
					{!results && pages.length > 0 && (
						<p className="search-label" aria-hidden="true">
							Recent
						</p>
					)}
					<ul
						id="search-results"
						role="listbox"
						aria-label={results ? 'Results' : 'Recent pages'}
					>
						{pages.map((page) => (
							<Hit
								key={page.id}
								page={page}
								project={projectName(page.project)}
								query={typed}
								selected={page === current}
								onHover={() => setActive(page.id)}
								onOpen={() => open(page)}
							/>
						))}
					</ul>
					{none && (
						<div className="search-note">
							<p>No pages match “{typed}”.</p>
							{within && (
								<button
									type="button"
									onClick={() => {
										choose(false)
										input.current?.focus()
									}}
								>
									Search everywhere
								</button>
							)}
						</div>
					)}
				</div>
			</div>

			<div className="search-foot" aria-hidden="true">
				<span>
					<kbd>↑↓</kbd> to move
				</span>
				<span>
					<kbd>↵</kbd> to open
				</span>
				<span className="search-count">{total}</span>
			</div>
			<p className="sr-only" role="status">
				{none ? `No pages match “${typed}”` : total}
			</p>
		</dialog>
	)
}
