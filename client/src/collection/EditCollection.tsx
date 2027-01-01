import { useState } from 'react'
import { FIELD_TYPES } from '../../../src/service/field-types'
import {
	api,
	ApiError,
	enc,
	type Collection,
	type Field,
	type Tree,
} from '../api'
import { FolderSelect } from '../dialogs'
import { refresh, useView } from '../local'
import { relationTargets } from '../local/views'
import { useProjects } from '../projects'
import { Field as Labelled, FormDialog } from '../ui'

type FieldDraft = {
	key: number
	id?: string
	name: string
	type: Field['type']
	options: string
	targetCollectionId: string
}

const draftsOf = (fields: Field[]): FieldDraft[] =>
	fields.map((f, key) => ({
		key,
		id: f.id,
		name: f.name,
		type: f.type,
		options: f.options?.join('\n') ?? '',
		targetCollectionId: f.targetCollectionId ?? '',
	}))

const fieldsOf = (drafts: FieldDraft[]) =>
	drafts.map((f) => ({
		id: f.id,
		name: f.name,
		type: f.type,
		...((f.type === 'select' || f.type === 'multi_select') && {
			// One option per line, as options may hold commas
			options: f.options
				.split('\n')
				.map((o) => o.trim())
				.filter(Boolean),
		}),
		...(f.type === 'relation' &&
			f.targetCollectionId && {
				targetCollectionId: f.targetCollectionId,
			}),
	}))

type Loss = { field: string; change: string; documents: number }

const lossText = (losses: Loss[]) =>
	`This would hide values in use: ${losses
		.map((l) => `"${l.field}" (${l.change}), rows affected: ${l.documents}`)
		.join('; ')}. Tick the box below to apply anyway.`

function Latest({ collection }: { collection: Collection }) {
	return (
		<div className="notice warn">
			<p>
				Version {collection.version}: <strong>{collection.name}</strong> in{' '}
				{collection.folder ?? 'the project root'}
				{collection.description && ` · ${collection.description}`}
			</p>
			<ul>
				{collection.fields.map((f) => (
					<li key={f.id}>
						{f.name} ({f.type.replace('_', ' ')})
						{f.options && `: ${f.options.join(' | ')}`}
					</li>
				))}
			</ul>
		</div>
	)
}

export function EditCollection({
	part,
	project,
	tree,
	collection,
	onClose,
}: {
	part: 'details' | 'fields'
	project: string
	tree: Tree
	collection: Collection
	onClose: () => void
}) {
	// What the dialog was opened on: only changes against it are sent
	const [opened] = useState(collection)
	const [base, setBase] = useState(collection.version)
	const [name, setName] = useState(collection.name)
	const [description, setDescription] = useState(collection.description)
	const [folder, setFolder] = useState(collection.folderId ?? '')
	const [fields, setFields] = useState(() => draftsOf(collection.fields))
	const [conflict, setConflict] = useState(false)
	const [refused, setRefused] = useState(false)
	const [force, setForce] = useState(false)
	const reachable = useView(
		(copy) => relationTargets(copy, project),
		`targets ${project}`,
	)
	const projects = useProjects()
	const elsewhere = Map.groupBy(
		reachable?.filter((c) => c.project !== project) ?? [],
		(c) => c.project,
	)
	const known = new Set(reachable?.map((c) => c.id))
	const set = (key: number, patch: Partial<FieldDraft>) =>
		setFields(fields.map((f) => (f.key === key ? { ...f, ...patch } : f)))
	const path = `/projects/${enc(project)}/collections/${collection.id}`
	const targets = (collections: { id: string; name: string }[]) =>
		collections.map((c) => (
			<option key={c.id} value={c.id}>
				{c.name}
			</option>
		))

	const save = async () => {
		const next = fieldsOf(fields)
		const changed =
			JSON.stringify(next) !== JSON.stringify(fieldsOf(draftsOf(opened.fields)))
		const ids = new Set(collection.fields.map((f) => f.id))
		try {
			await api(path, 'PATCH', {
				base_version: base,
				force,
				...(name !== opened.name && { name }),
				...(description !== opened.description && { description }),
				...(folder !== (opened.folderId ?? '') && { folder }),
				// A field someone else removed comes back as a new one
				...(changed && {
					fields: next.map((f) => ({
						...f,
						id: f.id && ids.has(f.id) ? f.id : undefined,
					})),
				}),
			})
		} catch (thrown) {
			if (!(thrown instanceof ApiError)) throw thrown
			if (thrown.code === 'in_use') {
				setRefused(true)
				throw new Error(lossText(thrown.data.losses as Loss[]), {
					cause: thrown,
				})
			}
			if (thrown.code === 'conflict' && thrown.data.current_version !== base) {
				setConflict(true)
				void refresh()
				throw new Error(
					'Someone else changed this collection, so nothing was saved. Your edits are still here.',
					{ cause: thrown },
				)
			}
			throw thrown
		}
		await refresh()
	}

	return (
		<FormDialog
			title={part === 'fields' ? 'Edit fields' : 'Rename or describe'}
			submit="Save collection"
			wide
			onClose={onClose}
			onSubmit={save}
		>
			{part === 'details' ? (
				<>
					<Labelled label="Name">
						<input
							required
							value={name}
							onChange={(e) => setName(e.target.value)}
						/>
					</Labelled>
					<Labelled label="Description">
						<textarea
							value={description}
							onChange={(e) => setDescription(e.target.value)}
						/>
					</Labelled>
					<FolderSelect
						folders={tree.folders}
						value={folder}
						onChange={setFolder}
					/>
				</>
			) : (
				<>
					{fields.map((field) => (
						<fieldset key={field.key} className="field-row">
							<input
								aria-label="Field name"
								required
								value={field.name}
								onChange={(e) => set(field.key, { name: e.target.value })}
							/>
							<select
								aria-label="Field type"
								value={field.type}
								onChange={(e) =>
									set(field.key, { type: e.target.value as Field['type'] })
								}
							>
								{FIELD_TYPES.map((type) => (
									<option key={type} value={type}>
										{type.replace('_', ' ')}
									</option>
								))}
							</select>
							{(field.type === 'select' || field.type === 'multi_select') && (
								<textarea
									aria-label={`Options of ${field.name}, one per line`}
									placeholder="One option per line"
									rows={Math.max(3, field.options.split('\n').length)}
									value={field.options}
									onChange={(e) => set(field.key, { options: e.target.value })}
								/>
							)}
							{field.type === 'relation' && (
								<select
									aria-label="Target collection"
									value={field.targetCollectionId}
									onChange={(e) =>
										set(field.key, { targetCollectionId: e.target.value })
									}
								>
									<option value="">Any page</option>
									{targets(tree.collections)}
									{[...elsewhere].map(([slug, collections]) => (
										<optgroup
											key={slug}
											label={
												projects.find((p) => p.slug === slug)?.name ?? slug
											}
										>
											{targets(collections)}
										</optgroup>
									))}
									{reachable &&
										field.targetCollectionId &&
										!known.has(field.targetCollectionId) && (
											<option value={field.targetCollectionId}>
												A collection of an unrelated project
											</option>
										)}
								</select>
							)}
							<button
								type="button"
								className="quiet"
								aria-label={`Remove field ${field.name}`}
								onClick={() =>
									setFields(fields.filter((f) => f.key !== field.key))
								}
							>
								Remove
							</button>
						</fieldset>
					))}
					<button
						type="button"
						onClick={() =>
							setFields([
								...fields,
								{
									key: Date.now(),
									name: '',
									type: 'text',
									options: '',
									targetCollectionId: '',
								},
							])
						}
					>
						+ Field
					</button>
				</>
			)}
			{conflict && (
				<>
					<Latest collection={collection} />
					<label className="check">
						<input
							type="checkbox"
							checked={base === collection.version}
							onChange={(e) =>
								setBase(e.target.checked ? collection.version : opened.version)
							}
						/>
						Save my changes over version {collection.version}
					</label>
				</>
			)}
			{refused && (
				<label className="check notice warn">
					<input
						type="checkbox"
						checked={force}
						onChange={(e) => setForce(e.target.checked)}
					/>
					Apply anyway and hide those values
				</label>
			)}
		</FormDialog>
	)
}
