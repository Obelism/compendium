import { SHARED_SLUG } from './shared'

// A project, its parent and its sub-projects; siblings are not family.
// `id` is the numbered SQL parameter holding the project's id.
export const familyOf = (id: string) =>
	`SELECT id FROM projects WHERE id = ${id} OR parent_id = ${id} OR id = (SELECT parent_id FROM projects WHERE id = ${id})`

// Where relations may point; `p` is the projects table in the query
export const reachableFrom = (id: string) =>
	`(p.id IN (${familyOf(id)}) OR p.slug = '${SHARED_SLUG}')`
