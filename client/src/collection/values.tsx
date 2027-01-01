import type { Field, Value } from '../api'
import { Icon, placeNamed, PlaceTile } from '../icons'
import { Link } from '../router'
import { shortDate, statusTone } from './format'

export const isStatus = (field: Field) =>
	field.type === 'select' && field.name.toLowerCase() === 'status'

export function DateText({ value }: { value: string }) {
	return <time dateTime={value}>{shortDate(value)}</time>
}

function Option({ field, value }: { field: Field; value: string }) {
	if (isStatus(field)) {
		const tone = statusTone(value)
		return tone === 'plain' ? (
			<span className="clip">{value}</span>
		) : (
			<span className={`chip ${tone}`}>
				<span className="clip">{value}</span>
			</span>
		)
	}
	if (!placeNamed(value)) return <span className="clip">{value}</span>
	return (
		<span className="area">
			<PlaceTile name={value} />
			{value}
		</span>
	)
}

const host = (url: string) => {
	try {
		const { host, pathname } = new URL(url)
		return host.replace(/^www\./, '') || pathname
	} catch {
		return url
	}
}

export function CellValue({
	field,
	value,
	titles,
}: {
	field: Field
	value: Value | undefined
	titles: Map<string, string>
}) {
	if (value === undefined) {
		return (
			<span className="none">
				<span aria-hidden="true">—</span>
				<span className="sr-only">Empty</span>
			</span>
		)
	}
	switch (field.type) {
		case 'checkbox':
			return value ? (
				<>
					<Icon name="check" />
					<span className="sr-only">Yes</span>
				</>
			) : (
				<span className="sr-only">No</span>
			)
		case 'date':
			return <DateText value={String(value)} />
		case 'url':
			return (
				<a
					className="clip"
					href={String(value)}
					title={String(value)}
					target="_blank"
					rel="noopener noreferrer"
				>
					{host(String(value))}
				</a>
			)
		case 'relation':
			return (
				<span className="clip">
					{(value as string[]).map((id, index) => (
						<span key={id}>
							{index > 0 && ', '}
							<Link href={`/d/${id}`}>{titles.get(id) ?? id}</Link>
						</span>
					))}
				</span>
			)
		case 'multi_select':
			return (
				<span className="tags">
					{(value as string[]).map((item) => (
						<span className="chip" key={item}>
							<span className="clip">{item}</span>
						</span>
					))}
				</span>
			)
		case 'select':
			return <Option field={field} value={String(value)} />
		default:
			return <span className="clip">{String(value)}</span>
	}
}
