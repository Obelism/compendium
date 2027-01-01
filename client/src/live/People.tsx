import { follow, nameOf, useFollowing, usePresence } from '.'
import { Icon } from '../icons'
import { useMe } from '../local'
import { usePhone } from '../media'
import { Menu } from '../Menu'
import './live.css'
import {
	fit,
	initials,
	keyOf,
	labelOf,
	presentOn,
	tintOf,
	type Present,
} from './presence'

export function Avatar({
	who,
	decorative,
}: {
	who: Present
	decorative?: boolean
}) {
	const label = labelOf(who)
	const look =
		who.kind === 'agent' ? `agent ${who.mode}` : `person ${tintOf(who.user)}`
	return (
		<span
			className={`avatar ${look}`}
			{...(decorative
				? { 'aria-hidden': true }
				: { role: 'img', 'aria-label': label, title: label })}
		>
			{who.kind === 'agent' ? (
				<Icon name="agent" size={16} />
			) : (
				initials(who.user)
			)}
		</span>
	)
}

function FollowButton({ user }: { user: string }) {
	const followed = useFollowing().user === user
	const name = nameOf(user)
	return (
		<button
			type="button"
			className={`follow ${tintOf(user)}`}
			aria-label={`Follow ${name}`}
			aria-pressed={followed}
			title={followed ? `Stop following ${name}` : `Follow ${name}`}
			// Keeps the caret where it is
			onPointerDown={(event) => event.preventDefault()}
			onClick={() => follow.toggle(user)}
		>
			<Avatar who={{ kind: 'person', user, you: false }} decorative />
		</button>
	)
}

function More({ hidden }: { hidden: Present[] }) {
	const followed = useFollowing().user
	const rest = hidden.map(labelOf)
	const label = `${rest.length} more: ${rest.join('; ')}`
	const people = hidden.filter((who) => who.kind === 'person')
	const count = <span className="avatar more">+{rest.length}</span>
	if (!people.length) {
		return (
			<span
				className="avatar more"
				role="img"
				aria-label={label}
				title={rest.join('\n')}
			>
				+{rest.length}
			</span>
		)
	}
	const ringed = people.find((who) => who.user === followed)
	return (
		<Menu
			label={label}
			trigger={count}
			keepFocus
			className={`follow ${ringed ? `${tintOf(ringed.user)} ringed` : ''}`}
			items={hidden.map((who) =>
				who.kind === 'agent'
					? { label: labelOf(who), disabled: true, onSelect: () => {} }
					: {
							label: `Follow ${nameOf(who.user)}`,
							checked: who.user === followed,
							onSelect: () => follow.toggle(who.user),
						},
			)}
		/>
	)
}

export function People({ page }: { page: string }) {
	const presence = usePresence()
	const me = useMe()?.user
	const max = usePhone() ? 3 : 4
	const present = presentOn(presence, page, me)
	if (!present.length) return null
	const { shown, rest } = fit(present, max)
	return (
		<ul className="people" aria-label="Also on this page">
			{shown.map((who) => (
				<li key={keyOf(who)} className={who.kind}>
					{who.kind === 'person' ? (
						<FollowButton user={who.user} />
					) : (
						<Avatar who={who} />
					)}
				</li>
			))}
			{!!rest.length && (
				<li>
					<More hidden={rest} />
				</li>
			)}
		</ul>
	)
}
