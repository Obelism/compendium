import {
	isForeignKeyViolation,
	isUniqueViolation,
	nameKey,
	newId,
	now,
	type Context,
} from './context'
import { fail } from './errors'
import { buildFields } from './fields'
import * as s from './schemas'
import { getTemplate } from './settings'
import { SHARED_SLUG } from './shared'
import { templateCollections, type Template } from './template'

export type ProjectRow = {
	id: string
	slug: string
	name: string
	description: string
	status: 'active' | 'archived'
	parent_id: string | null
	created_at: string
	updated_at: string
}

export async function getProject(
	ctx: Context,
	ref: string,
): Promise<ProjectRow> {
	const row = await ctx.db
		.prepare('SELECT * FROM projects WHERE slug = ?1 OR id = ?1')
		.bind(ref)
		.first<ProjectRow>()
	return row ?? fail('not_found', `No project "${ref}"`)
}

const PUBLIC = `SELECT p.slug, p.name, p.description, p.status, r.slug AS parent, p.created_at, p.updated_at
	FROM projects p LEFT JOIN projects r ON r.id = p.parent_id`

type PublicProject = Omit<ProjectRow, 'id' | 'parent_id'> & {
	parent: string | null
}

async function publicProject(ctx: Context, id: string) {
	const row = await ctx.db
		.prepare(`${PUBLIC} WHERE p.id = ?`)
		.bind(id)
		.first<PublicProject>()
	return row ?? fail('not_found', `No project "${id}"`)
}

export async function listProjects(ctx: Context) {
	const { results } = await ctx.db
		.prepare(
			`${PUBLIC} ORDER BY COALESCE(r.status, p.status), COALESCE(r.slug, p.slug),
				p.parent_id IS NOT NULL, p.status, p.slug`,
		)
		.all<PublicProject>()
	return { projects: results }
}

// A parent has no parent itself and is not shared. ?1 is the parent's id
const MAY_BE_PARENT = `EXISTS (SELECT 1 FROM projects WHERE id = ?1 AND parent_id IS NULL AND slug <> '${SHARED_SLUG}')`

const NO_PARENT = (slug: string) =>
	`"${slug}" cannot be a parent: it is a sub-project itself, or shared. There is one level of sub-projects.`

const slugify = (name: string) =>
	name
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, '-')
		.slice(0, 50)
		.replace(/^-+|-+$/g, '')

function templateStatements(
	ctx: Context,
	template: Template,
	projectId: string,
	at: string,
) {
	const folders = template.folders.map((folder, position) =>
		ctx.db
			.prepare(
				'INSERT INTO folders (id, project_id, name, name_key, description, position, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)',
			)
			.bind(
				newId(),
				projectId,
				folder.name,
				nameKey(folder.name),
				folder.description,
				position,
				at,
			),
	)
	const collections = templateCollections(template).map((collection) =>
		ctx.db
			.prepare(
				'INSERT INTO collections (id, project_id, name, name_key, description, fields, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7)',
			)
			.bind(
				newId(),
				projectId,
				collection.name,
				nameKey(collection.name),
				collection.description,
				JSON.stringify(buildFields(collection.fields, [])),
				at,
			),
	)
	return [...folders, ...collections]
}

export async function createProject(ctx: Context, input: unknown) {
	const data = s.parse(s.createProject, input)
	const slug = data.slug ?? slugify(data.name)
	if (!slug) fail('invalid_input', 'Pass a slug for this name')
	const parent = data.parent ? await getProject(ctx, data.parent) : null
	const id = newId()
	const at = now()
	const insert = ctx.db
		.prepare(
			`INSERT INTO projects (id, parent_id, slug, name, description, created_at, updated_at)
			SELECT ?2, ?1, ?3, ?4, ?5, ?6, ?6 WHERE ?1 IS NULL OR ${MAY_BE_PARENT}`,
		)
		.bind(parent?.id ?? null, id, slug, data.name, data.description ?? '', at)
	const template = data.template === false ? null : await getTemplate(ctx)
	let created: number | undefined
	try {
		const results = await ctx.db.batch([
			insert,
			...(template ? templateStatements(ctx, template, id, at) : []),
		])
		created = results[0]?.meta.changes
	} catch (error) {
		if (isUniqueViolation(error)) {
			fail('name_taken', `A project with slug "${slug}" already exists`)
		}
		// Without the project row the template rows break their foreign key
		if (!parent || !isForeignKeyViolation(error)) throw error
	}
	if (!created) fail('invalid_input', NO_PARENT(data.parent ?? ''))
	return publicProject(ctx, id)
}

export async function updateProject(ctx: Context, input: unknown) {
	const data = s.parse(s.updateProject, input)
	const project = await getProject(ctx, data.project)
	if (project.slug === SHARED_SLUG && data.status === 'archived') {
		fail('forbidden', 'The shared project cannot be archived')
	}
	const moving = data.parent !== undefined
	const parent = data.parent ? await getProject(ctx, data.parent) : null
	if (parent && project.slug === SHARED_SLUG) {
		fail('invalid_input', 'The shared project cannot be a sub-project')
	}
	if (parent?.id === project.id) {
		fail('invalid_input', 'A project cannot be its own parent')
	}
	// One statement, so concurrent updates cannot build a second level
	const result = await ctx.db
		.prepare(
			`UPDATE projects SET name = COALESCE(?4, name), description = COALESCE(?5, description),
				status = COALESCE(?6, status), updated_at = ?7,
				parent_id = CASE WHEN ?3 THEN ?1 ELSE parent_id END
			WHERE id = ?2 AND (?1 IS NULL OR (
				${MAY_BE_PARENT} AND NOT EXISTS (SELECT 1 FROM projects WHERE parent_id = ?2)
			))`,
		)
		.bind(
			parent?.id ?? null,
			project.id,
			moving ? 1 : 0,
			data.name ?? null,
			data.description ?? null,
			data.status ?? null,
			now(),
		)
		.run()
	if (parent && !result.meta.changes) {
		const children = await ctx.db
			.prepare('SELECT 1 FROM projects WHERE parent_id = ?')
			.bind(project.id)
			.first()
		fail(
			'invalid_input',
			children
				? `"${project.slug}" has sub-projects, so it cannot become one`
				: NO_PARENT(parent.slug),
		)
	}
	return publicProject(ctx, project.id)
}
