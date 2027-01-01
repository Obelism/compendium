// What shows without a copy while a page still holds text that is not saved
import { useSyncExternalStore } from 'react'
import { saves } from './document/saves'
import { titleOf } from './document/store'
import { openNew } from './draft'
import { useLocal } from './local'
import { Link } from './router'
import { Page } from './TopBar'

export function Holding() {
	useSyncExternalStore(saves.subscribe, () => saves.revision)
	const gone = useLocal((state) => state.gone)
	const unsaved = saves
		.all()
		.filter(
			({ state }) =>
				state.pending || !!state.kept || state.phase === 'conflict',
		)
	return (
		<Page>
			<h1>{gone ? "You're signed out" : 'Loading…'}</h1>
			<p>Text that is not saved yet:</p>
			<ul>
				{unsaved.map((session) => {
					const { key, id } = session
					const { doc } = session.state
					const title = titleOf(session)
					return (
						<li key={key}>
							{id ? (
								<Link href={`/d/${id}`}>{title}</Link>
							) : (
								<button
									type="button"
									className="quiet"
									onClick={() =>
										openNew({ ...doc, collectionId: doc.collection?.id }, key)
									}
								>
									{title}
								</button>
							)}
						</li>
					)
				})}
			</ul>
		</Page>
	)
}
