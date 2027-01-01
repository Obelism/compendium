import type { Field, Row as ApiRow } from '../api'
import { Icon } from '../icons'
import { Link } from '../router'
import type { Sort } from './format'
import { CellValue, DateText, isStatus } from './values'
import { own } from '../../../src/service/shared'

export type Row = Pick<ApiRow, 'id' | 'title' | 'properties' | 'updated_at'>

type Props = {
	name: string
	fields: Field[]
	rows: Row[]
	titles: Map<string, string>
}

export function RowTable({
	name,
	fields,
	rows,
	titles,
	heading,
	sort,
	onSort,
}: Props & {
	heading: string
	sort: Sort
	onSort: (sort: Sort) => void
}) {
	const header = (field: string, label: string, kind?: string) => {
		const sorted = sort.field === field ? sort.direction : undefined
		return (
			<th
				key={field}
				scope="col"
				className={kind}
				aria-sort={sorted && (sorted === 'asc' ? 'ascending' : 'descending')}
			>
				<button
					type="button"
					className="quiet"
					onClick={() =>
						onSort({ field, direction: sorted === 'asc' ? 'desc' : 'asc' })
					}
				>
					<span className="clip">{label}</span>
					{sorted && (
						<span aria-hidden="true">{sorted === 'asc' ? '↑' : '↓'}</span>
					)}
				</button>
			</th>
		)
	}
	const kind = (f: Field) => (isStatus(f) ? 'status' : f.type)
	return (
		<div className="scroll rows" tabIndex={0} aria-label="Rows" role="region">
			<table>
				<caption className="sr-only">{name}</caption>
				<thead>
					<tr>
						{header('title', heading, 'name')}
						{fields.map((f) => header(f.name, f.name, kind(f)))}
						{header('updated_at', 'Updated', 'date')}
					</tr>
				</thead>
				<tbody>
					{rows.map((row) => {
						// Covers the cell, so the whole row opens the page
						const cover = (
							<Link
								className="cover"
								href={`/d/${row.id}`}
								tabIndex={-1}
								aria-hidden="true"
							/>
						)
						return (
							<tr key={row.id}>
								<th scope="row" className="name">
									<Link href={`/d/${row.id}`} title={row.title}>
										<Icon name="document" />
										<span className="clip">{row.title}</span>
									</Link>
								</th>
								{fields.map((f) => (
									<td key={f.id} className={kind(f)}>
										{cover}
										<CellValue
											field={f}
											value={own(row.properties, f.name)}
											titles={titles}
										/>
									</td>
								))}
								<td className="date">
									{cover}
									<DateText value={row.updated_at} />
								</td>
							</tr>
						)
					})}
				</tbody>
			</table>
		</div>
	)
}

export function RowList({ name, fields, rows, titles }: Props) {
	const status = fields.find(isStatus)
	const area = fields.find((f) => f.type === 'select' && f !== status)
	const date = fields.find((f) => f.type === 'date')
	return (
		<ul className="row-list" aria-label={name}>
			{rows.map((row) => (
				<li key={row.id}>
					<Link href={`/d/${row.id}`}>
						<span className="name">{row.title}</span>
						<span className="meta">
							{[status, area].map((f) => {
								const value = f && own(row.properties, f.name)
								return (
									f &&
									value !== undefined && (
										<CellValue
											key={f.id}
											field={f}
											value={value}
											titles={titles}
										/>
									)
								)
							})}
							<DateText
								value={String(
									(date && own(row.properties, date.name)) ?? row.updated_at,
								)}
							/>
						</span>
					</Link>
				</li>
			))}
		</ul>
	)
}
