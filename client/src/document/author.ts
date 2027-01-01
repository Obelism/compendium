export type Revision = {
	version: number
	title: string
	author: string
	source: string
	created_at: string
}

type Authored = Pick<Revision, 'source' | 'author'>

export const shortName = (author: string) => author.split('@')[0] ?? author

export function who(revision: Authored, user: string | undefined) {
	if (revision.source === 'mcp') return 'an agent'
	if (revision.author === user) return 'you'
	return shortName(revision.author)
}

// Names are left as they are written
export function label(revision: Authored, user: string | undefined) {
	const name = who(revision, user)
	if (name === 'an agent') return 'An agent'
	return name === 'you' ? 'You' : name
}
