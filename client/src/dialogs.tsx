import { useState } from 'react'
import { api, enc, type Doc, type Folder, type Tree } from './api'
import { local, refresh } from './local'
import { mayBeParent, useProjects } from './projects'
import { navigate } from './router'
import { Field, FormDialog } from './ui'

export function FolderSelect({
	folders,
	value,
	onChange,
	label = 'Folder',
}: {
	folders: Folder[]
	value: string
	onChange: (id: string) => void
	label?: string
}) {
	const sorted = [...folders].sort((a, b) => a.path.localeCompare(b.path))
	return (
		<Field label={label}>
			<select value={value} onChange={(e) => onChange(e.target.value)}>
				<option value="">Project root</option>
				{sorted.map((folder) => (
					<option key={folder.id} value={folder.id}>
						{folder.path}
					</option>
				))}
			</select>
		</Field>
	)
}

export function ParentSelect({
	value,
	onChange,
	exclude,
	disabled,
}: {
	value: string
	onChange: (slug: string) => void
	exclude?: string
	disabled?: boolean
}) {
	const options = useProjects().filter(
		(p) => mayBeParent(p) && p.slug !== exclude,
	)
	return (
		<Field label="Parent project">
			<select
				value={value}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value)}
			>
				<option value="">None</option>
				{options.map((p) => (
					<option key={p.slug} value={p.slug}>
						{p.name}
						{p.status === 'archived' && ' (archived)'}
					</option>
				))}
			</select>
		</Field>
	)
}

export function NewProject({
	parent: initialParent = '',
	onClose,
}: {
	parent?: string
	onClose: () => void
}) {
	const [parent, setParent] = useState(initialParent)
	const [name, setName] = useState('')
	const [description, setDescription] = useState('')
	const [template, setTemplate] = useState(true)
	return (
		<FormDialog
			title={initialParent ? 'New sub-project' : 'New project'}
			submit="Create project"
			onClose={onClose}
			onSubmit={async () => {
				const project = await api<{ slug: string }>('/projects', 'POST', {
					name,
					description,
					template,
					parent,
				})
				await refresh()
				navigate(`/p/${project.slug}`)
			}}
		>
			<Field label="Name">
				<input
					data-autofocus
					required
					value={name}
					onChange={(e) => setName(e.target.value)}
				/>
			</Field>
			<Field label="Description">
				<textarea
					value={description}
					onChange={(e) => setDescription(e.target.value)}
				/>
			</Field>
			<ParentSelect value={parent} onChange={setParent} />
			<label className="check">
				<input
					type="checkbox"
					checked={template}
					onChange={(e) => setTemplate(e.target.checked)}
				/>
				Add starter folders and collections
			</label>
		</FormDialog>
	)
}

export function FolderDialog({
	tree,
	folder,
	parentId = '',
	onClose,
}: {
	tree: Tree
	folder?: Folder
	parentId?: string
	onClose: () => void
}) {
	// Untouched fields follow the folder, and only edited ones are sent
	const [edits, setEdits] = useState<{
		name?: string
		description?: string
		parent?: string
	}>({})
	const {
		name = folder?.name ?? '',
		description = folder?.description ?? '',
		parent = folder ? (folder.parentId ?? '') : parentId,
	} = edits
	const edit = (part: typeof edits) => setEdits({ ...edits, ...part })
	const base = `/projects/${enc(tree.project.slug)}/folders`
	return (
		<FormDialog
			title={folder ? 'Edit folder' : 'New folder'}
			submit={folder ? 'Save folder' : 'Create folder'}
			onClose={onClose}
			onSubmit={async () => {
				if (folder) {
					await api(`${base}/${folder.id}`, 'PATCH', edits)
				} else {
					await api(base, 'POST', { path: name, parent, description })
				}
				await refresh()
			}}
		>
			<Field label="Name">
				<input
					data-autofocus
					required
					value={name}
					onChange={(e) => edit({ name: e.target.value })}
				/>
			</Field>
			<Field label="What belongs here">
				<textarea
					value={description}
					onChange={(e) => edit({ description: e.target.value })}
				/>
			</Field>
			<FolderSelect
				label="Inside"
				folders={tree.folders.filter(
					(f) =>
						!folder ||
						(f.id !== folder.id && !f.path.startsWith(`${folder.path}/`)),
				)}
				value={parent}
				onChange={(next) => edit({ parent: next })}
			/>
		</FormDialog>
	)
}

export function NewCollection({
	tree,
	folderId = '',
	onClose,
}: {
	tree: Tree
	folderId?: string
	onClose: () => void
}) {
	const [name, setName] = useState('')
	const [description, setDescription] = useState('')
	const [folder, setFolder] = useState(folderId)
	return (
		<FormDialog
			title="New collection"
			submit="Create collection"
			onClose={onClose}
			onSubmit={async () => {
				const created = await api<{ id: string }>(
					`/projects/${enc(tree.project.slug)}/collections`,
					'POST',
					{ name, description, folder },
				)
				await refresh()
				navigate(`/p/${tree.project.slug}/c/${created.id}`)
			}}
		>
			<Field label="Name">
				<input
					data-autofocus
					required
					value={name}
					onChange={(e) => setName(e.target.value)}
				/>
			</Field>
			<Field label="Description">
				<textarea
					value={description}
					onChange={(e) => setDescription(e.target.value)}
				/>
			</Field>
			<FolderSelect
				folders={tree.folders}
				value={folder}
				onChange={setFolder}
			/>
		</FormDialog>
	)
}

export function MoveDocument({
	tree,
	doc,
	onClose,
}: {
	tree: Tree
	doc: Doc
	onClose: () => void
}) {
	const [target, setTarget] = useState(
		doc.collection ? `c:${doc.collection.id}` : `f:${doc.folderId ?? ''}`,
	)
	return (
		<FormDialog
			title="Move document"
			submit="Move"
			onClose={onClose}
			onSubmit={async () => {
				const id = target.slice(2)
				local.put(
					await api<Doc>(`/documents/${doc.id}/move`, 'POST', {
						base_version: doc.version,
						...(target.startsWith('c:') ? { collection: id } : { folder: id }),
					}),
				)
				await refresh()
			}}
		>
			<Field label="Move to">
				<select value={target} onChange={(e) => setTarget(e.target.value)}>
					<optgroup label="Folders">
						<option value="f:">Project root</option>
						{tree.folders.map((f) => (
							<option key={f.id} value={`f:${f.id}`}>
								{f.path}
							</option>
						))}
					</optgroup>
					<optgroup label="Collections">
						{tree.collections.map((c) => (
							<option key={c.id} value={`c:${c.id}`}>
								{c.folder ? `${c.folder}/${c.name}` : c.name}
							</option>
						))}
					</optgroup>
				</select>
			</Field>
		</FormDialog>
	)
}
