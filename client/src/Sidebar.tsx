import { Icon } from './icons'
import { ProjectTree, type Place } from './ProjectTree'
import { useMe } from './local'
import { Link } from './router'
import { confirmSignOut } from './session'
import { Wordmark } from './Wordmark'

const apple = /Mac|iPhone|iPad/.test(navigator.userAgent)

export function Sidebar({
	place,
	onSearch,
	onNewProject,
	onCollapse,
}: {
	place: Place
	onSearch: () => void
	onNewProject: () => void
	onCollapse: () => void
}) {
	const me = useMe()
	return (
		<nav className="sidebar" aria-label="Sidebar">
			<div className="sidebar-head">
				<Wordmark />
				<button
					type="button"
					className="icon-button"
					aria-label="Hide sidebar"
					data-hide-sidebar
					onClick={onCollapse}
				>
					<Icon name="sidebar" />
				</button>
			</div>
			<div className="sidebar-top">
				<button type="button" className="search-pill" onClick={onSearch}>
					<Icon name="search" size={16} />
					<span>Search</span>
					<kbd>{apple ? '⌘K' : 'Ctrl K'}</kbd>
				</button>
				<ul className="tree">
					<li>
						<div className="tree-row level-0">
							<Link href="/">
								<span className="tile plain">
									<Icon name="home" />
								</span>
								Home
							</Link>
						</div>
					</li>
				</ul>
			</div>
			<div className="sidebar-scroll">
				<div className="section-head">
					<h2>Projects</h2>
					<button
						type="button"
						className="icon-button"
						aria-label="New project"
						title="New project"
						onClick={onNewProject}
					>
						<Icon name="plus" size={16} />
					</button>
				</div>
				<ProjectTree place={place} />
			</div>
			<footer>
				<Link href="/guides">Guides</Link>
				<Link href="/settings">Settings</Link>
				{me?.auth === 'access' && (
					<button type="button" onClick={() => void confirmSignOut()}>
						Sign out
					</button>
				)}
			</footer>
		</nav>
	)
}
