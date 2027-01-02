import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
	MAX_DESCRIPTION,
	MAX_NAME,
	MAX_TEMPLATE_FOLDERS,
} from '../../src/service/limits'
import type { Logo } from '../../src/service/sync-types'
import {
	DEFAULT_TEMPLATE,
	TEMPLATE_COLLECTIONS,
	type Template,
} from '../../src/service/template'
import { api, message, useData } from './api'
import { Icon, placeNamed, Tile } from './icons'
import { local, refresh, useCopy } from './local'
import { equal } from './local/equal'
import { ACCEPT, readLogo } from './logo'
import { Overview } from './Overview'
import { Page, Pending } from './TopBar'
import { Notice } from './ui'

type FolderDraft = { key: number; name: string; description: string }

let lastKey = 0
const draftsOf = (folders: Template['folders']): FolderDraft[] =>
	folders.map((folder) => ({ ...folder, key: ++lastKey }))

function TemplateForm({ saved }: { saved: Template }) {
	// Held here, so that a reload never overwrites edits
	const [folders, setFolders] = useState(() => draftsOf(saved.folders))
	const [collections, setCollections] = useState(saved.collections)
	const [state, setState] = useState({ saved: false, error: '' })
	const [busy, setBusy] = useState(false)
	const list = useRef<HTMLOListElement>(null)
	const add = useRef<HTMLButtonElement>(null)

	const edited = () => setState({ saved: false, error: '' })
	const change = (next: FolderDraft[]) => {
		setFolders(next)
		edited()
	}
	const set = (key: number, patch: Partial<FolderDraft>) =>
		change(folders.map((f) => (f.key === key ? { ...f, ...patch } : f)))
	const find = (index: number, selector: string) =>
		list.current?.children[index]?.querySelector<HTMLElement>(selector)

	const move = (from: number, by: -1 | 1) => {
		const to = from + by
		const next = [...folders]
		next.splice(to, 0, ...next.splice(from, 1))
		flushSync(() => change(next))
		// At either end the button that was used is disabled
		const way = to === 0 ? 1 : to === next.length - 1 ? -1 : by
		find(to, `[data-move="${way}"]`)?.focus()
	}
	const remove = (index: number) => {
		const next = folders.filter((_, i) => i !== index)
		flushSync(() => change(next))
		const neighbour = find(Math.min(index, next.length - 1), '[data-remove]')
		;(neighbour ?? add.current)?.focus()
	}

	return (
		<form
			className="settings instance-settings"
			onSubmit={async (event) => {
				event.preventDefault()
				const focused = document.activeElement
				setBusy(true)
				edited()
				try {
					const next = await api<Template>('/settings/template', 'PUT', {
						folders: folders.map(({ name, description }) => ({
							name,
							description,
						})),
						collections,
					})
					// Same rows, so the focused one stays
					setFolders(
						next.folders.map((f, i) => ({
							...f,
							key: folders[i]?.key ?? ++lastKey,
						})),
					)
					setCollections(next.collections)
					setState({ saved: true, error: '' })
				} catch (thrown) {
					setState({ saved: false, error: message(thrown) })
				}
				// Disabling the form took the focus
				flushSync(() => setBusy(false))
				if (
					focused instanceof HTMLElement &&
					document.activeElement === document.body
				) {
					focused.focus()
				}
			}}
		>
			<fieldset disabled={busy}>
				<h3 id="starter-folders">Starter folders</h3>
				{!folders.length && <p className="muted">No folders are added.</p>}
				<ol
					className="starter-folders"
					aria-labelledby="starter-folders"
					ref={list}
				>
					{folders.map((folder, index) => {
						const name = folder.name.trim() || `folder ${index + 1}`
						const known = placeNamed(folder.name.trim())
						return (
							<li key={folder.key}>
								<div className="starter-head">
									<Tile icon={known?.icon ?? 'folder'} tint={known?.tint} />
									<input
										aria-label={`Name of ${name}`}
										placeholder="Folder name"
										required
										maxLength={MAX_NAME}
										value={folder.name}
										onChange={(e) => set(folder.key, { name: e.target.value })}
									/>
								</div>
								<textarea
									aria-label={`What belongs in ${name}`}
									placeholder="What belongs here"
									rows={2}
									maxLength={MAX_DESCRIPTION}
									value={folder.description}
									onChange={(e) =>
										set(folder.key, { description: e.target.value })
									}
								/>
								<div className="starter-actions">
									<button
										type="button"
										className="icon-button"
										aria-label={`Move ${name} up`}
										title="Move up"
										data-move="-1"
										disabled={index === 0}
										onClick={() => move(index, -1)}
									>
										<Icon name="up" />
									</button>
									<button
										type="button"
										className="icon-button"
										aria-label={`Move ${name} down`}
										title="Move down"
										data-move="1"
										disabled={index === folders.length - 1}
										onClick={() => move(index, 1)}
									>
										<Icon name="down" />
									</button>
									<button
										type="button"
										className="quiet"
										aria-label={`Remove ${name}`}
										data-remove
										onClick={() => remove(index)}
									>
										Remove
									</button>
								</div>
							</li>
						)
					})}
				</ol>
				<button
					type="button"
					ref={add}
					disabled={folders.length >= MAX_TEMPLATE_FOLDERS}
					onClick={() => {
						flushSync(() =>
							change([
								...folders,
								...draftsOf([{ name: '', description: '' }]),
							]),
						)
						find(folders.length, 'input')?.focus()
					}}
				>
					<Icon name="plus" size={16} />
					Add folder
				</button>
				<fieldset className="starter-collections">
					<legend>Starter collections</legend>
					{TEMPLATE_COLLECTIONS.map(({ name, description }) => (
						<label key={name} className="check">
							<input
								type="checkbox"
								aria-labelledby={`collection-${name}`}
								aria-describedby={`about-${name}`}
								checked={collections.includes(name)}
								onChange={(e) => {
									setCollections(
										e.target.checked
											? [...collections, name]
											: collections.filter((c) => c !== name),
									)
									edited()
								}}
							/>
							<span>
								<span id={`collection-${name}`}>{name}</span>
								<span id={`about-${name}`} className="muted">
									{description}
								</span>
							</span>
						</label>
					))}
				</fieldset>
				{state.error && <Notice tone="error">{state.error}</Notice>}
				<div className="row">
					<button type="submit" className="primary">
						Save settings
					</button>
					<button
						type="button"
						onClick={() => {
							setFolders(draftsOf(DEFAULT_TEMPLATE.folders))
							setCollections(DEFAULT_TEMPLATE.collections)
							edited()
						}}
					>
						Use the defaults
					</button>
					<span role="status" className="muted">
						{state.saved && 'Saved'}
					</span>
				</div>
			</fieldset>
		</form>
	)
}

// As chosen here: either may be empty until saved
type LogoDraft = { light: string | null; dark: string | null }

const draftOf = (logo: Logo | null | undefined): LogoDraft =>
	logo ?? { light: null, dark: null }

function LogoField({
	name,
	label,
	hint,
	shown,
	chosen,
	disabled,
	onChoose,
	onRemove,
}: {
	name: 'light' | 'dark'
	label: string
	hint?: string
	shown: string | null
	chosen: boolean
	disabled?: boolean
	onChoose: (file: File) => void
	onRemove: () => void
}) {
	const input = useRef<HTMLInputElement>(null)
	const id = `logo-${name}`
	return (
		<div className="logo-field" role="group" aria-labelledby={`${id}-label`}>
			<h3 id={`${id}-label`}>{label}</h3>
			<div className={`logo-preview ${name}`}>
				{shown ? <img src={shown} alt={`Preview: ${label}`} /> : 'No image'}
			</div>
			{hint && (
				<p id={`${id}-hint`} className="muted">
					{hint}
				</p>
			)}
			<div className="row">
				<input
					ref={input}
					id={id}
					type="file"
					className="sr-only"
					accept={ACCEPT}
					aria-labelledby={`${id}-label ${id}-choose`}
					aria-describedby={hint && `${id}-hint`}
					disabled={disabled}
					onChange={(event) => {
						const file = event.target.files?.[0]
						// So that the same file can be chosen again
						event.target.value = ''
						if (file) onChoose(file)
					}}
				/>
				<label id={`${id}-choose`} htmlFor={id}>
					{chosen ? 'Replace image' : 'Choose image'}
				</label>
				{chosen && (
					<button
						type="button"
						className="quiet"
						aria-label={`Remove ${label.toLowerCase()}`}
						onClick={() => {
							flushSync(onRemove)
							input.current?.focus()
						}}
					>
						Remove
					</button>
				)}
			</div>
		</div>
	)
}

function LogoForm() {
	const saved = draftOf(useCopy((copy) => copy.logo, 'logo'))
	// Only once something is chosen here, so that a sync never overwrites it
	const [draft, setDraft] = useState<LogoDraft>()
	const [state, setState] = useState({ saved: false, error: '' })
	const [busy, setBusy] = useState(false)
	const [reading, setReading] = useState(0)
	// A file read after a later choice or removal is dropped
	const turns = useRef({ light: 0, dark: 0 })
	// Kept after saving while the copy is behind, as when offline by then
	if (draft && state.saved && equal(saved, draft)) setDraft(undefined)
	const { light, dark } = draft ?? saved

	const change = (patch: Partial<LogoDraft>) => {
		setDraft((held) => {
			const next = { ...(held ?? draftOf(local.state.copy?.logo)), ...patch }
			return next.light ? next : { light: null, dark: null }
		})
		setState({ saved: false, error: '' })
	}
	const choose = async (name: keyof LogoDraft, file: File) => {
		setState({ saved: false, error: '' })
		setReading((n) => n + 1)
		const turn = ++turns.current[name]
		const latest = () => turns.current[name] === turn
		try {
			const image = await readLogo(file)
			if (latest()) change({ [name]: image })
		} catch (thrown) {
			if (latest()) setState({ saved: false, error: message(thrown) })
		}
		setReading((n) => n - 1)
	}
	const remove = (name: keyof LogoDraft) => {
		turns.current[name]++
		change({ [name]: null })
	}

	return (
		<form
			className="settings instance-settings"
			aria-label="Logo"
			onSubmit={async (event) => {
				event.preventDefault()
				// The copy may be behind, and would undo someone else's change
				if (!draft) return setState({ saved: true, error: '' })
				const focused = document.activeElement
				setBusy(true)
				setState({ saved: false, error: '' })
				try {
					const { logo } = await api<{ logo: Logo | null }>(
						'/settings/logo',
						'PUT',
						{ light, dark },
					)
					setDraft(draftOf(logo))
					setState({ saved: true, error: '' })
					void refresh()
				} catch (thrown) {
					setState({ saved: false, error: message(thrown) })
				}
				// Disabling the form took the focus
				flushSync(() => setBusy(false))
				if (
					focused instanceof HTMLElement &&
					document.activeElement === document.body
				) {
					focused.focus()
				}
			}}
		>
			<fieldset disabled={busy}>
				<LogoField
					name="light"
					label="Logo"
					shown={light}
					chosen={!!light}
					onChoose={(file) => choose('light', file)}
					onRemove={() => remove('light')}
				/>
				<LogoField
					name="dark"
					label="Logo for dark mode"
					hint="Optional. Without it, the same logo is used."
					shown={dark ?? light}
					chosen={!!dark}
					disabled={!light}
					onChoose={(file) => choose('dark', file)}
					onRemove={() => remove('dark')}
				/>
				{state.error && <Notice tone="error">{state.error}</Notice>}
				<div className="row">
					<button type="submit" className="primary" disabled={reading > 0}>
						Save logo
					</button>
					<span role="status" className="muted">
						{state.saved && 'Saved'}
					</span>
				</div>
			</fieldset>
		</form>
	)
}

export function InstanceSettingsPage() {
	const { data, error } = useData<Template>('/settings/template')
	// A later failed fetch must not take the form away
	const [first, setFirst] = useState<Template>()
	if (data && !first) setFirst(data)
	if (!first) return <Pending error={error} />
	return (
		<Page wide crumbs={[{ label: 'Settings' }]}>
			<Overview>
				<h1>Settings</h1>
				<h2>Logo</h2>
				<p>Shows instead of "Compendium" for everyone who uses it.</p>
				<LogoForm />
				<h2>New projects</h2>
				<p>What new projects start with. Existing projects don't change.</p>
				<TemplateForm saved={first} />
			</Overview>
		</Page>
	)
}
