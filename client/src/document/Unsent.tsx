import { useSyncExternalStore } from 'react'
import { PageTile } from '../icons'
import { useMe } from '../local'
import { Row, Section } from '../Overview'
import { useOffline } from '../pwa/OfflineLabel'
import { saves } from './saves'
import { titleOf, type Session } from './store'

function why({ state }: Session) {
	if (state.phase === 'conflict') {
		return 'Changed elsewhere: choose which text to keep'
	}
	if (state.phase === 'failed') return state.error
	if (state.invalid) return state.invalid.message
	if (state.kept) return 'Text set aside after a conflict'
	return 'Waiting to be sent'
}

// Every page with text the server does not have yet, once it takes a while
export function Unsent() {
	useSyncExternalStore(saves.subscribe, () => saves.revision)
	const user = useMe()?.user
	const offline = useOffline()
	const unsent = saves.all().filter((session) => {
		const { pending, kept } = session.state
		if (session.heldFrom(user)) return false
		return session.troubled || !!kept || (pending && offline)
	})
	if (!unsent.length) return null
	return (
		<Section title="Not sent yet">
			<ul className="entries">
				{unsent.map((session) => (
					<Row
						key={session.key}
						href={`/d/${session.pageId}`}
						icon={<PageTile folder={null} collection={null} />}
						title={titleOf(session)}
						detail={why(session)}
					/>
				))}
			</ul>
		</Section>
	)
}
