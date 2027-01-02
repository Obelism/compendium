import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { Change, Project } from './api'
import { Icon, PageTile, ProjectTile } from './icons'
import { count } from './lists'
import { Overview, Row } from './Overview'
import { label } from './document/author'
import { useMe, useView } from './local'
import { Unsent } from './document/Unsent'
import { recentDocuments } from './local/views'
import { useProjects } from './projects'
import { Link, navigate } from './router'
import { confirmSignOut } from './session'
import { Page } from './TopBar'
import { dayHeading, groupByDay, stamp, time } from './when'

const PHONE_CHANGES = 5

function Changes({
	changes,
	projects,
}: {
	changes: Change[]
	projects: Project[]
}) {
	const me = useMe()?.user
	const [all, setAll] = useState(false)
	const list = useRef<HTMLDivElement>(null)
	const later = new Set(changes.slice(PHONE_CHANGES))
	const name = (slug: string) =>
		projects.find((p) => p.slug === slug)?.name ?? slug
	return (
		<div className={all ? 'changes all' : 'changes'} ref={list}>
			{groupByDay(changes).map((group) => {
				const day = group[0]?.updated_at ?? ''
				return (
					<section
						key={day}
						className={group.every((c) => later.has(c)) ? 'day later' : 'day'}
					>
						<h2>
							<time dateTime={day}>{dayHeading(day)}</time>
						</h2>
						<ul className="entries">
							{group.map((change) => (
								<li
									key={change.id}
									className={later.has(change) ? 'later' : undefined}
								>
									<Link href={`/d/${change.id}`} className="entry">
										<span className="entry-icon">
											<PageTile
												folder={change.folder}
												collection={change.collection}
											/>
										</span>
										<span className="entry-text">
											<span className="entry-title">{change.title}</span>
											<span className="entry-detail phone-only">
												<span className="detail-name">
													{name(change.project)}
												</span>
												<span className="detail-time">
													,{' '}
													<time dateTime={change.updated_at}>
														{stamp(change.updated_at)}
													</time>
												</span>
											</span>
										</span>
										<span className="change-project">
											{name(change.project)}
										</span>
										<span className="change-who">
											{label(
												{ source: change.source, author: change.updated_by },
												me,
											)}
											,{' '}
											<time dateTime={change.updated_at}>
												{time(change.updated_at)}
											</time>
										</span>
									</Link>
								</li>
							))}
						</ul>
					</section>
				)
			})}
			{!all && later.size > 0 && (
				<button
					type="button"
					className="more"
					onClick={() => {
						flushSync(() => setAll(true))
						list.current?.querySelector<HTMLElement>('li.later a')?.focus()
					}}
				>
					Show more
				</button>
			)}
		</div>
	)
}

function ProjectRows({
	projects,
	all,
}: {
	projects: Project[]
	all: Project[]
}) {
	return (
		<ul className="entries projects">
			{projects.map((project) => {
				const subs = all.filter(
					(p) => p.parent === project.slug && p.status === 'active',
				).length
				return (
					<Row
						key={project.slug}
						href={`/p/${project.slug}`}
						icon={<ProjectTile name={project.name} />}
						title={project.name}
						detail={subs > 0 && count(subs, 'sub-project')}
						meta={<Icon name="right" />}
					/>
				)
			})}
		</ul>
	)
}

export function HomePage({ onNewProject }: { onNewProject: () => void }) {
	const user = useMe()
	const all = useProjects()
	const changes = useView((copy) => recentDocuments(copy), 'recent') ?? []
	const top = all.filter((p) => !p.parent)
	const active = top.filter((p) => p.status === 'active')
	const archived = top.filter((p) => p.status === 'archived')
	const newProject = (
		<button type="button" className="new-project" onClick={onNewProject}>
			<Icon name="plus" size={15} />
			New project
		</button>
	)
	return (
		<Page
			wide
			crumbs={[{ label: 'Home', href: '/' }]}
			tile={
				<span className="tile plain small">
					<Icon name="home" size={16} />
				</span>
			}
			menu={[
				{ label: 'New project', onSelect: onNewProject },
				{ label: 'Guides', onSelect: () => navigate('/guides') },
				{ label: 'Settings', onSelect: () => navigate('/settings') },
				...(user?.auth === 'access'
					? [{ label: 'Sign out', onSelect: () => void confirmSignOut() }]
					: []),
			]}
		>
			<Overview
				aside={
					<nav aria-labelledby="home-projects">
						<h2 id="home-projects">Projects</h2>
						<ProjectRows projects={active} all={all} />
						{newProject}
						{archived.length > 0 && (
							<details>
								<summary>Archived projects</summary>
								<ProjectRows projects={archived} all={all} />
							</details>
						)}
					</nav>
				}
			>
				<Unsent />
				<h1 className="home-title">
					<span className="desktop-only">What changed</span>
					<span className="phone-only">Recent changes</span>
				</h1>
				{!changes.length && (
					<div className="empty">
						<p>
							Nothing has been written yet. Create a project, or add a page to
							one.
						</p>
						{newProject}
					</div>
				)}
				{!!changes.length && <Changes changes={changes} projects={all} />}
			</Overview>
		</Page>
	)
}
