import type { ReactNode } from 'react'
import { Link } from './router'

/** Reading column with an optional margin column beside or below it */
export function Overview({
	aside,
	children,
}: {
	aside?: ReactNode
	children: ReactNode
}) {
	return (
		<div className="overview">
			<div className="overview-columns">
				<div className="overview-main">{children}</div>
				<div className="overview-aside">{aside}</div>
			</div>
		</div>
	)
}

export function Section({
	title,
	children,
}: {
	title: ReactNode
	children: ReactNode
}) {
	return (
		<section className="section">
			<h2>{title}</h2>
			{children}
		</section>
	)
}

export function Row({
	href,
	icon,
	title,
	detail,
	meta,
	tooltip,
}: {
	href: string
	icon: ReactNode
	title: string
	detail?: ReactNode
	meta?: ReactNode
	tooltip?: string
}) {
	return (
		<li>
			<Link href={href} className="entry" title={tooltip || undefined}>
				<span className="entry-icon">{icon}</span>
				<span className="entry-text">
					<span className="entry-title">{title}</span>
					{detail && <span className="entry-detail">{detail}</span>}
				</span>
				{meta && <span className="entry-meta">{meta}</span>}
			</Link>
		</li>
	)
}
