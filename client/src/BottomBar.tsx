import { Icon } from './icons'
import { Link } from './router'

export function BottomBar({
	onSearch,
	onNew,
	newLabel,
}: {
	onSearch: () => void
	onNew: () => void
	newLabel: string
}) {
	return (
		<nav className="bottombar" aria-label="Quick actions">
			<Link href="/" aria-label="Home">
				<Icon name="home" size={24} />
			</Link>
			<button
				type="button"
				className="quiet"
				aria-label="Search"
				onClick={onSearch}
			>
				<Icon name="search" size={24} />
			</button>
			<button
				type="button"
				className="primary"
				aria-label={newLabel}
				onClick={onNew}
			>
				<Icon name="plus" size={22} />
			</button>
		</nav>
	)
}
