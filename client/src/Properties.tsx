import { isUrl, own, SHARED_SLUG } from '../../src/service/shared'
import type { Field, Value } from './api'
import { useCopy } from './local'
import { relationCandidates } from './local/views'
import { useProjects } from './projects'
import { Link } from './router'

type Draft = Record<string, Value | null>

type Props = {
	field: Field
	value: Value | null | undefined
	onChange: (value: Value | null) => void
	project: string
	titles?: Record<string, string>
}

type Candidate = { id: string; title: string; project: string }

// The family and shared, this project first and shared last
export function useCandidates(project: string, target: string | undefined) {
	const documents = useCopy(
		(copy) => relationCandidates(copy, project, target),
		`candidates ${project} ${target}`,
	)
	const projects = useProjects()
	const rank = (slug: string) =>
		slug === project ? 0 : slug === SHARED_SLUG ? 2 : 1
	return [...Map.groupBy(documents ?? [], (d) => d.project)]
		.sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
		.map(([slug, documents]) => ({
			label:
				slug === project
					? 'This project'
					: (projects.find((p) => p.slug === slug)?.name ?? slug),
			documents,
		}))
}

function Relation({ field, value, onChange, project, titles }: Props) {
	const ids = Array.isArray(value) ? value : []
	const groups = useCandidates(project, field.targetCollectionId)
	const names = new Map([
		...Object.entries(titles ?? {}),
		...groups.flatMap((g) =>
			g.documents.map((d) => [d.id, d.title] as [string, string]),
		),
	])
	const options = (documents: Candidate[]) =>
		documents
			.filter((d) => !ids.includes(d.id))
			.map((d) => (
				<option key={d.id} value={d.id}>
					{d.title}
				</option>
			))
	return (
		<div className="chips">
			{ids.map((id) => (
				<span key={id} className="chip">
					<Link href={`/d/${id}`}>{names.get(id) ?? id}</Link>
					<button
						type="button"
						className="quiet"
						aria-label={`Remove ${names.get(id) ?? id}`}
						onClick={() => onChange(ids.filter((other) => other !== id))}
					>
						×
					</button>
				</span>
			))}
			<select
				aria-label={`Add to ${field.name}`}
				value=""
				onChange={(event) => onChange([...ids, event.target.value])}
			>
				<option value="">Add…</option>
				{groups.map((group) => (
					<optgroup key={group.label} label={group.label}>
						{options(group.documents)}
					</optgroup>
				))}
			</select>
		</div>
	)
}

function Input(props: Props) {
	const { field, value, onChange } = props
	const label = field.name
	switch (field.type) {
		case 'checkbox':
			return (
				<input
					type="checkbox"
					aria-label={label}
					checked={value === true}
					onChange={(e) => onChange(e.target.checked)}
				/>
			)
		case 'number':
			return (
				<input
					type="number"
					step="any"
					aria-label={label}
					value={typeof value === 'number' ? value : ''}
					onChange={(e) =>
						onChange(e.target.value === '' ? null : e.target.valueAsNumber)
					}
				/>
			)
		case 'select':
			return (
				<select
					aria-label={label}
					value={typeof value === 'string' ? value : ''}
					onChange={(e) => onChange(e.target.value || null)}
				>
					<option value="">—</option>
					{field.options?.map((option) => (
						<option key={option}>{option}</option>
					))}
				</select>
			)
		case 'multi_select': {
			const picked = Array.isArray(value) ? value : []
			return (
				<fieldset className="chips" aria-label={label}>
					{field.options?.map((option) => (
						<label key={option} className="check">
							<input
								type="checkbox"
								checked={picked.includes(option)}
								onChange={(e) =>
									onChange(
										e.target.checked
											? [...picked, option]
											: picked.filter((o) => o !== option),
									)
								}
							/>
							{option}
						</label>
					))}
				</fieldset>
			)
		}
		case 'relation':
			return <Relation {...props} />
		default:
			return (
				<input
					type={field.type === 'text' ? 'text' : field.type}
					aria-label={label}
					value={typeof value === 'string' ? value : ''}
					onChange={(e) => onChange(e.target.value || null)}
				/>
			)
	}
}

export function Properties({
	fields,
	values,
	onChange,
	project,
	titles,
}: {
	fields: Field[]
	values: Draft
	onChange: (values: Draft) => void
	project: string
	titles?: Record<string, string>
}) {
	return (
		<dl className="properties">
			{fields.map((field) => {
				const value = own(values, field.name)
				return (
					<div key={field.id}>
						<dt>{field.name}</dt>
						<dd>
							<Input
								field={field}
								value={value}
								project={project}
								titles={titles}
								onChange={(next) => onChange({ ...values, [field.name]: next })}
							/>
							{field.type === 'url' &&
								typeof value === 'string' &&
								isUrl(value) && (
									<a href={value} target="_blank" rel="noopener noreferrer">
										Open
									</a>
								)}
						</dd>
					</div>
				)
			})}
		</dl>
	)
}
