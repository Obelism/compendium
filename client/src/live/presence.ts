import type { AgentActivity, PersonAt } from '../../../src/app/live-types'
import { shortName } from '../document/author'
import type { Tint } from '../icons'

export type Agent = AgentActivity & { until: number }

export type Presence = { people: PersonAt[]; agents: Agent[] }

export const NOBODY: Presence = { people: [], agents: [] }

export type Person = {
	kind: 'person'
	user: string
	/** The viewer, with the page open elsewhere */
	you: boolean
}

export type AgentAt = {
	kind: 'agent'
	user: string
	name: string
	mode: Agent['mode']
}

export type Present = Person | AgentAt

const TINTS: Tint[] = ['coral', 'butter', 'lilac', 'sky', 'mint']

export function initials(user: string) {
	const parts = shortName(user).split(/[._+\-\s]+/u)
	return parts
		.filter(Boolean)
		.slice(0, 2)
		.map((part) => String([...part][0]).toUpperCase())
		.join('')
}

export function tintOf(user: string): Tint {
	let hash = 0
	for (const char of user) {
		hash = (Math.imul(hash, 31) + char.charCodeAt(0)) >>> 0
	}
	return TINTS[hash % TINTS.length] ?? 'sky'
}

export function labelOf(present: Present) {
	if (present.kind === 'person') {
		return present.you ? 'You, in another window' : shortName(present.user)
	}
	return `${present.name}, for ${shortName(present.user)}, ${present.mode}`
}

export const keyOf = (present: Present) =>
	`${present.kind} ${present.user} ${present.kind === 'agent' ? present.name : ''}`

const byName = (a: Present, b: Present) => keyOf(a).localeCompare(keyOf(b))

// People first. The server leaves this window out
export function presentOn(
	{ people, agents }: Presence,
	page: string,
	me: string | undefined,
): Present[] {
	const users = new Set(
		people.filter((one) => one.page === page).map((one) => one.user),
	)
	const persons = [...users].map((user): Person => ({
		kind: 'person',
		user,
		you: user === me,
	}))
	const working = agents
		.filter((one) => one.page === page)
		.map(({ user, name, mode }): AgentAt => {
			return { kind: 'agent', user, name, mode }
		})
	return [...persons.sort(byName), ...working.sort(byName)]
}

// Agents are what this is for, so one always keeps a place, editing ones first
export function fit(present: Present[], max: number) {
	if (present.length <= max) return { shown: present, rest: [] }
	const people = present.filter((one) => one.kind === 'person')
	const agents = present
		.filter((one) => one.kind === 'agent')
		.sort((a, b) => Number(b.mode === 'editing') - Number(a.mode === 'editing'))
	const first = people.slice(0, agents.length ? max - 1 : max)
	const shown = [...first, ...agents.slice(0, max - first.length)]
	return { shown, rest: present.filter((one) => !shown.includes(one)) }
}

export const unexpired = (agents: Agent[], now: number) =>
	agents.filter((agent) => agent.until > now)
