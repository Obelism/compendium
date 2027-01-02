import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import {
	MAX_DESCRIPTION,
	MAX_NAME,
	MAX_TEMPLATE_FOLDERS,
} from '../../src/service/limits'
import {
	DEFAULT_TEMPLATE,
	TEMPLATE_COLLECTIONS,
	type Template,
} from '../../src/service/template'
import { api, message, useData } from './api'
import { Icon, placeNamed, Tile } from './icons'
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
				<h2>New projects</h2>
				<p>What new projects start with. Existing projects don't change.</p>
				<TemplateForm saved={first} />
			</Overview>
		</Page>
	)
}
