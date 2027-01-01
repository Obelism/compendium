import { useContext, type ReactNode } from 'react'
import { Icon } from './icons'
import { Menu, type MenuItem } from './Menu'
import { OfflineLabel } from './pwa/OfflineLabel'
import { Link } from './router'
import { Shell } from './shell'
import { Loading } from './ui'
import { Wordmark } from './Wordmark'

export type Crumb = {
	label: string
	href?: string
	folder?: boolean
	/** Shown in the breadcrumb in place of the label */
	node?: ReactNode
}

export type TopBarProps = {
	/** Ancestors first, the current page last */
	crumbs?: Crumb[]
	tile?: ReactNode
	menu?: MenuItem[]
	actions?: ReactNode
}

export function TopBar({ crumbs = [], tile, menu, actions }: TopBarProps) {
	const { collapsed, expand, newPage, newLabel } = useContext(Shell)
	const parent = crumbs.slice(0, -1).findLast((c) => c.href)
	const home = crumbs.length === 1 && crumbs[0]?.href === '/'
	return (
		<header className="page-head">
			{collapsed && (
				<button
					type="button"
					className="icon-button show-sidebar"
					aria-label="Show sidebar"
					data-show-sidebar
					onClick={expand}
				>
					<Icon name="sidebar" />
				</button>
			)}
			{home ? (
				<Wordmark className="phone-brand" />
			) : (
				<Link href={parent?.href ?? '/'} className="back">
					<Icon name="back" />
					<span>{parent?.label ?? 'Home'}</span>
				</Link>
			)}
			<nav className="crumbs" aria-label="Breadcrumb">
				{tile}
				<ol>
					{crumbs.map((crumb, index) => {
						const current = index === crumbs.length - 1
						return (
							<li key={index}>
								{crumb.node ??
									(crumb.href && !current ? (
										<Link href={crumb.href}>{crumb.label}</Link>
									) : (
										<span aria-current={current ? 'page' : undefined}>
											{crumb.label}
										</span>
									))}
							</li>
						)
					})}
				</ol>
			</nav>
			<div className="page-actions">
				<OfflineLabel />
				{actions}
				{!!menu?.length && <Menu label="Page actions" items={menu} />}
				<button type="button" className="primary new-page" onClick={newPage}>
					<Icon name="plus" size={15} />
					<span className="clip">{newLabel}</span>
				</button>
			</div>
		</header>
	)
}

export function Page({
	wide,
	children,
	...bar
}: TopBarProps & { wide?: boolean; children: ReactNode }) {
	return (
		<>
			<TopBar {...bar} />
			<div className={wide ? 'content wide' : 'content'}>{children}</div>
		</>
	)
}

export function Pending({
	error,
	retry,
}: {
	error?: string
	retry?: () => void
}) {
	return (
		<Page>
			<h1 className={error ? undefined : 'sr-only'}>
				{error ? 'Page unavailable' : 'Loading'}
			</h1>
			<Loading error={error} />
			{error && retry && (
				<button type="button" onClick={retry}>
					Try again
				</button>
			)}
		</Page>
	)
}
