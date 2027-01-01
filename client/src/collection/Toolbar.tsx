import { useEffect, useRef, useState } from 'react'
import type { Field } from '../api'
import { Icon } from '../icons'
import { Menu } from '../Menu'
import { useCandidates } from '../Properties'
import { Field as Labelled, FormDialog } from '../ui'
import {
	conditionText,
	lowerName,
	newFilter,
	opLabel,
	opsOf,
	sortText,
	type Filter,
	type Sort,
} from './format'

function PageSelect({
	project,
	field,
	value,
	onChange,
}: {
	project: string
	field: Field
	value: string
	onChange: (value: string, text: string) => void
}) {
	const groups = useCandidates(project, field.targetCollectionId)
	return (
		<select
			required
			value={value}
			onChange={(e) =>
				onChange(e.target.value, e.target.selectedOptions[0]?.textContent ?? '')
			}
		>
			<option value="">Choose…</option>
			{groups.map((group) => (
				<optgroup key={group.label} label={group.label}>
					{group.documents.map((d) => (
						<option key={d.id} value={d.id}>
							{d.title}
						</option>
					))}
				</optgroup>
			))}
		</select>
	)
}

function AddFilter({
	project,
	fields,
	onAdd,
	onClose,
}: {
	project: string
	fields: Field[]
	onAdd: (filter: Filter) => void
	onClose: () => void
}) {
	const [filter, setFilter] = useState(() => newFilter('title'))
	const field = fields.find((f) => f.name === filter.field)
	const options = filter.op !== 'contains' ? field?.options : undefined
	const value = (next: string, text?: string) =>
		setFilter({ ...filter, value: next, text })

	return (
		<FormDialog
			title="Filter"
			submit="Add filter"
			onClose={onClose}
			onSubmit={async () => onAdd(filter)}
		>
			<Labelled label="Field">
				<select
					data-autofocus
					value={filter.field}
					onChange={(e) => {
						const name = e.target.value
						const type = fields.find((f) => f.name === name)?.type
						setFilter(newFilter(name, type))
					}}
				>
					<option value="title">Title</option>
					<option value="tags">Tags</option>
					{fields.map((f) => (
						<option key={f.id}>{f.name}</option>
					))}
				</select>
			</Labelled>
			<Labelled label="Condition">
				<select
					value={filter.op}
					onChange={(e) =>
						setFilter({
							...newFilter(filter.field, field?.type),
							op: e.target.value,
						})
					}
				>
					{opsOf(filter.field, field?.type).map((op) => (
						<option key={op} value={op}>
							{opLabel(op, field?.type)}
						</option>
					))}
				</select>
			</Labelled>
			{filter.op !== 'is_empty' && field?.type !== 'checkbox' && (
				<Labelled label="Value">
					{field?.type === 'relation' ? (
						<PageSelect
							project={project}
							field={field}
							value={filter.value}
							onChange={value}
						/>
					) : options ? (
						<select
							required
							value={filter.value}
							onChange={(e) => value(e.target.value)}
						>
							<option value="">Choose…</option>
							{options.map((option) => (
								<option key={option}>{option}</option>
							))}
						</select>
					) : (
						<input
							required
							type={
								field?.type === 'date' || field?.type === 'number'
									? field.type
									: 'text'
							}
							step={field?.type === 'number' ? 'any' : undefined}
							value={filter.value}
							onChange={(e) => value(e.target.value)}
						/>
					)}
				</Labelled>
			)}
		</FormDialog>
	)
}

export function Toolbar({
	project,
	name,
	fields,
	filters,
	onFilters,
	sort,
	onSort,
	search,
	onSearch,
}: {
	project: string
	name: string
	fields: Field[]
	filters: Filter[]
	onFilters: (filters: Filter[]) => void
	sort: Sort
	onSort: (sort: Sort) => void
	search: string
	onSearch: (text: string) => void
}) {
	const [adding, setAdding] = useState(false)
	const filterButton = useRef<HTMLButtonElement>(null)
	const chips = useRef<HTMLUListElement>(null)
	const removed = useRef<number>(null)
	useEffect(() => {
		if (removed.current === null) return
		const next = chips.current?.querySelectorAll('button')[removed.current]
		;(next ?? filterButton.current)?.focus()
		removed.current = null
	}, [filters])
	const typeOf = (field: string) => fields.find((f) => f.name === field)?.type
	const sorts: Sort[] = [
		{ field: 'created_at', direction: 'desc' },
		{ field: 'created_at', direction: 'asc' },
		{ field: 'updated_at', direction: 'desc' },
		{ field: 'updated_at', direction: 'asc' },
		...['title', ...fields.map((f) => f.name)].flatMap((field): Sort[] => [
			{ field, direction: 'asc' },
			{ field, direction: 'desc' },
		]),
	]
	const label = sortText(sort, typeOf(sort.field))
	const searchLabel = `Search ${lowerName(name)}`

	return (
		<>
			<div className="collection-tools">
				<div className="pills">
					<button
						ref={filterButton}
						type="button"
						className="pill"
						aria-haspopup="dialog"
						onClick={() => setAdding(true)}
					>
						<Icon name="filter" size={15} />
						Filter
					</button>
					<Menu
						label={`Sort: ${label}`}
						className="pill"
						trigger={
							<>
								<Icon name="sort" size={15} />
								<span>{label}</span>
							</>
						}
						items={sorts.map((s) => ({
							label: sortText(s, typeOf(s.field)),
							checked: s.field === sort.field && s.direction === sort.direction,
							onSelect: () => onSort(s),
						}))}
					/>
				</div>
				<label className="collection-search">
					<Icon name="search" size={15} />
					<input
						type="search"
						aria-label={searchLabel}
						placeholder={searchLabel}
						maxLength={500}
						value={search}
						onChange={(e) => onSearch(e.target.value)}
					/>
				</label>
			</div>
			{filters.length > 0 && (
				<ul ref={chips} className="active-filters" aria-label="Active filters">
					{filters.map((filter, index) => {
						const text = conditionText(filter, typeOf(filter.field))
						return (
							<li key={index} className="chip">
								<span>{text}</span>
								<button
									type="button"
									className="quiet"
									aria-label={`Remove filter: ${text}`}
									onClick={() => {
										removed.current = index
										onFilters(filters.filter((_, i) => i !== index))
									}}
								>
									<Icon name="close" size={14} />
								</button>
							</li>
						)
					})}
				</ul>
			)}
			{adding && (
				<AddFilter
					project={project}
					fields={fields}
					onAdd={(filter) => onFilters([...filters, filter])}
					onClose={() => setAdding(false)}
				/>
			)}
		</>
	)
}
