import { own } from '../../../src/service/shared'
import type { Doc, Value } from '../api'
import { merge3 } from './merge'

export type Fields = {
	title: string
	tags: string[]
	body: string
	properties: Record<string, Value | null>
}

export type Patch = Partial<Fields>

export const fieldsOf = (
	doc: Pick<Doc, 'title' | 'tags' | 'body' | 'properties'>,
): Fields => ({
	title: doc.title,
	tags: doc.tags,
	body: doc.body,
	properties: doc.properties ?? {},
})

export const same = (a: unknown, b: unknown) =>
	JSON.stringify(a ?? null) === JSON.stringify(b ?? null)

// Only what changed, so untouched values are never rewritten
export function changes(saved: Fields, draft: Fields): Patch {
	const properties = Object.fromEntries(
		Object.entries(draft.properties).filter(
			([name, value]) => !same(value, own(saved.properties, name)),
		),
	)
	return {
		// The server keeps the previous title while the field is empty
		...(draft.title !== saved.title &&
			draft.title.trim() && { title: draft.title }),
		...(draft.body !== saved.body && { body: draft.body }),
		...(!same(draft.tags, saved.tags) && { tags: draft.tags }),
		...(Object.keys(properties).length && { properties }),
	}
}

export const applyPatch = (fields: Fields, patch: Patch): Fields => ({
	...fields,
	...patch,
	properties: { ...fields.properties, ...patch.properties },
})

export const joinPatches = (first: Patch, next: Patch): Patch => ({
	...first,
	...next,
	...((first.properties || next.properties) && {
		properties: { ...first.properties, ...next.properties },
	}),
})

export const isEmpty = (patch: Patch) => !Object.keys(patch).length

// As the server will store it
export const stored = (patch: Patch): Patch => ({
	...patch,
	...(patch.title !== undefined && { title: patch.title.trim() }),
})

export const holds = (fields: Fields, { properties, ...rest }: Patch) =>
	Object.entries(rest).every(([key, value]) =>
		same(value, fields[key as keyof Fields]),
	) &&
	Object.entries(properties ?? {}).every(([name, value]) =>
		same(value, fields.properties[name]),
	)

// Takes out of `patch` what is still the value the server refused
export function withhold(
	patch: Patch,
	refused: Patch,
): { send: Patch; held: Patch } {
	const send: Patch = {}
	const held: Patch = {}
	const side = (value: unknown, was: unknown) =>
		was !== undefined && same(value, was) ? held : send
	for (const [key, value] of Object.entries(patch)) {
		if (key === 'properties') continue
		const name = key as Exclude<keyof Patch, 'properties'>
		Object.assign(side(value, refused[name]), { [name]: value })
	}
	for (const [name, value] of Object.entries(patch.properties ?? {})) {
		const target = side(value, refused.properties?.[name])
		target.properties = { ...target.properties, [name]: value }
	}
	return { send, held }
}

// What a validation message blames, else every property in the patch
export function blamed(message: string, patch: Patch): Patch {
	const named: Patch = {}
	// A lone field has nothing to be saved without
	if (patch.title !== undefined && /(^|; )title\b/.test(message)) {
		named.title = patch.title
	}
	if (patch.tags && /(^|; )tags\b/.test(message)) named.tags = patch.tags
	const properties = Object.entries(patch.properties ?? {}).filter(([name]) =>
		message.includes(`"${name}"`),
	)
	if (properties.length) named.properties = Object.fromEntries(properties)
	if (!isEmpty(named)) return named
	return patch.properties ? { properties: patch.properties } : {}
}

// A title field the user cleared, as opposed to one never filled
export const emptied = (saved: Fields, mine: Fields) =>
	!mine.title.trim() && !!saved.title.trim()

// `saved` is `base` as typed here, before the server normalised it. Where both
// sides changed the same thing, mine is kept and `clean` is false.
export function mergeFields(
	base: Fields,
	saved: Fields,
	mine: Fields,
	theirs: Fields,
): { fields: Fields; clean: boolean } {
	let clean = true
	const pick = <T>(was: T, typed: T, now: T, remote: T): T => {
		if (same(remote, was)) return now
		if (same(now, typed)) return remote
		if (same(remote, now)) return now
		clean = false
		return now
	}
	// An empty field is not a title to save, but clearing it still clashes with a
	// rename
	if (emptied(saved, mine) && theirs.title !== base.title) clean = false
	const title = mine.title.trim()
		? pick(base.title, saved.title, mine.title, theirs.title)
		: mine.title
	const tags = pick(base.tags, saved.tags, mine.tags, theirs.tags)

	let body = theirs.body
	if (mine.body !== saved.body) {
		const merged = merge3(base.body, mine.body, theirs.body)
		if (merged === null) clean = false
		body = merged ?? mine.body
	}

	const names = new Set(
		[mine.properties, theirs.properties].flatMap(Object.keys),
	)
	const properties = Object.fromEntries(
		[...names].map((name) => [
			name,
			pick(
				own(base.properties, name),
				own(saved.properties, name),
				own(mine.properties, name),
				own(theirs.properties, name),
			) ?? null,
		]),
	)
	return { fields: { title, tags, body, properties }, clean }
}
