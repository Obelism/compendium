// An older app ignores what it does not know
export type Tab = { user: string; tab: string }

/** An offset, and hashes of the text around it */
export type Pos = { at: number; before: number; after: number }

export type Caret = { anchor: Pos; head: Pos }

/** top is the first position in view, so a reader can be followed */
export type Where = { caret: Caret | null; top: Pos | null }

export type PersonAt = {
	id: string
	user: string
	page: string
} & Partial<Where>

export type AgentActivity = {
	user: string
	name: string
	page: string
	mode: 'reading' | 'editing'
}

export type Change = { id?: string; version?: number }

// Early enough that a throttled timer still beats the server's limit
export const RENEW_AFTER = 8 * 60_000

// Closed as one socket too many for a user
export const TOO_MANY = 4002

export type ServerMessage =
	| { type: 'hello'; user: string }
	| { type: 'people'; people: PersonAt[] }
	| { type: 'agents'; agents: (AgentActivity & { left: number })[] }
	| ({ type: 'changed' } & Change)
	| ({ type: 'caret'; id: string } & Where & Acted)

// False when it was not their own doing, and absent from apps that cannot tell
type Acted = { acted?: boolean }

export type ClientMessage =
	| ({ type: 'at'; page: string | null } & Acted)
	| ({ type: 'caret' } & Where & Acted)
