import type { Context } from './context'
import { reachableFrom } from './family'
import type { Field, Value } from './fields'
import * as L from './limits'
import { getProject } from './projects'
import { relatedIds } from './query-core'
import * as s from './schemas'

const REACHABLE = reachableFrom('?1')

export async function relationCandidates(ctx: Context, input: unknown) {
	const data = s.parse(s.relationCandidates, input)
	const project = await getProject(ctx, data.project)
	const { results } = await ctx.db
		.prepare(
			`SELECT id, title, project FROM (
				SELECT d.id, d.title, p.slug AS project, d.updated_at,
					row_number() OVER (PARTITION BY p.id ORDER BY d.updated_at DESC) AS n
				FROM documents d JOIN projects p ON p.id = d.project_id
				WHERE d.archived_at IS NULL AND ${REACHABLE} AND (?2 IS NULL OR d.collection_id = ?2)
			) WHERE n <= ${L.LIST_MAX} ORDER BY updated_at DESC`,
		)
		.bind(project.id, data.collection ?? null)
		.all<{ id: string; title: string; project: string }>()
	return { documents: results }
}

export async function relationTargets(ctx: Context, input: unknown) {
	const data = s.parse(s.projectOnly, input)
	const project = await getProject(ctx, data.project)
	const { results } = await ctx.db
		.prepare(
			`SELECT c.id, c.name, p.slug AS project
			FROM collections c JOIN projects p ON p.id = c.project_id
			WHERE ${REACHABLE} ORDER BY p.slug, c.name_key LIMIT ${L.TREE_COLLECTIONS_MAX}`,
		)
		.bind(project.id)
		.all<{ id: string; name: string; project: string }>()
	return { collections: results }
}

export async function relatedTitles(
	ctx: Context,
	fields: Field[],
	rows: Record<string, Value>[],
): Promise<Record<string, string> | undefined> {
	const ids = relatedIds(fields, rows)
	if (!ids.length) return undefined
	const { results } = await ctx.db
		.prepare(
			'SELECT id, title FROM documents WHERE id IN (SELECT value FROM json_each(?))',
		)
		.bind(JSON.stringify(ids))
		.all<{ id: string; title: string }>()
	return Object.fromEntries(results.map((r) => [r.id, r.title]))
}
