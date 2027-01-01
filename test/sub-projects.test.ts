import { applyD1Migrations } from 'cloudflare:test'
import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { newId } from '../src/service/context'
import { count, ctx, expectError, newProject } from './helpers'
import { ok, tool } from './mcp-client'

async function child(parent: string, template = false): Promise<string> {
	const slug = `p-${newId(8)}`
	await service.createProject(ctx, { name: slug, slug, parent, template })
	return slug
}

const parentOf = async (slug: string) =>
	(await service.listProjects(ctx)).projects.find((p) => p.slug === slug)
		?.parent

const nested = () =>
	count(
		'SELECT COUNT(*) AS n FROM projects c JOIN projects p ON p.id = c.parent_id WHERE p.parent_id IS NOT NULL',
	)

describe('migration 0002', () => {
	it('keeps the data of a database created under 0001', async () => {
		const db = env.MIGRATION_DB
		const initial = env.TEST_MIGRATIONS.slice(0, 1)
		await applyD1Migrations(db, initial)
		const at = '2026-01-01T00:00:00.000Z'
		await db.batch(
			[
				`INSERT INTO projects (id, slug, name, created_at, updated_at) VALUES ('p1', 'old', 'Old', '${at}', '${at}')`,
				`INSERT INTO folders (id, project_id, name, name_key, created_at, updated_at) VALUES ('f1', 'p1', 'F', 'f', '${at}', '${at}')`,
				`INSERT INTO documents (id, project_id, folder_id, title, write_id, created_by, updated_by, created_at, updated_at) VALUES ('d1', 'p1', 'f1', 'Kept', 'w', 'a', 'a', '${at}', '${at}')`,
				`INSERT INTO revisions (document_id, version, title, body, properties, tags, author, source, created_at) VALUES ('d1', 1, 'Kept', '', '{}', '[]', 'a', 'web', '${at}')`,
			].map((sql) => db.prepare(sql)),
		)
		await applyD1Migrations(db, env.TEST_MIGRATIONS)
		const row = await db
			.prepare(
				`SELECT p.parent_id, d.title FROM documents d JOIN projects p ON p.id = d.project_id WHERE d.id = 'd1'`,
			)
			.first()
		expect(row).toEqual({ parent_id: null, title: 'Kept' })
		expect(
			(await db.prepare('PRAGMA foreign_key_check').all()).results,
		).toEqual([])
		for (const sql of [
			`UPDATE projects SET parent_id = 'p1' WHERE id = 'p1'`,
			`UPDATE projects SET parent_id = 'nope' WHERE id = 'p1'`,
			`UPDATE projects SET parent_id = 'shared000000' WHERE id = 'p1'`,
			`UPDATE projects SET parent_id = 'p1' WHERE slug = 'shared'`,
		]) {
			await expect(db.prepare(sql).run(), sql).rejects.toThrow()
		}
	})
})

describe('sub-project rules', () => {
	it('attaches, moves and detaches', async () => {
		const [a, b] = [await newProject(), await newProject()]
		const sub = await child(a)
		expect(await parentOf(sub)).toBe(a)
		expect(await parentOf(a)).toBeNull()
		const update = (input: object) =>
			service.updateProject(ctx, { project: sub, ...input })
		expect(await update({ name: 'Renamed' })).toMatchObject({ parent: a })
		expect(await update({ parent: b })).toMatchObject({ parent: b })
		expect(await update({ parent: '' })).toMatchObject({ parent: null })
	})

	it('allows one level and keeps shared out', async () => {
		const [a, b] = [await newProject(), await newProject()]
		const sub = await child(a)
		const set = (project: string, parent: string) =>
			service.updateProject(ctx, { project, parent })
		await expectError(child(sub), 'invalid_input')
		await expectError(set(b, sub), 'invalid_input')
		await expectError(set(a, b), 'invalid_input')
		await expectError(set(b, b), 'invalid_input')
		await expectError(set(b, 'shared'), 'invalid_input')
		await expectError(set('shared', b), 'invalid_input')
		await expectError(child('shared', true), 'invalid_input')
		await expectError(child('nope'), 'not_found')
		expect(await nested()).toBe(0)
	})

	it('holds under concurrent updates', async () => {
		for (let round = 0; round < 3; round++) {
			const [a, b, c] = [
				await newProject(),
				await newProject(),
				await newProject(),
			]
			const set = (project: string, parent: string) =>
				service.updateProject(ctx, { project, parent })
			const won = async (...attempts: Promise<unknown>[]) =>
				(await Promise.allSettled(attempts)).filter(
					(r) => r.status === 'fulfilled',
				).length
			expect(await won(set(a, b), set(b, a))).toBe(1)

			const [d, e] = [await newProject(), await newProject()]
			expect(await won(set(c, d), set(d, e))).toBe(1)

			const [f, g] = [await newProject(), await newProject()]
			expect(await won(child(f, true), set(f, g))).toBe(1)
			expect(await nested()).toBe(0)
		}
		// A refused creation leaves no template rows behind
		expect(
			await count(
				'SELECT COUNT(*) AS n FROM folders WHERE project_id NOT IN (SELECT id FROM projects)',
			),
		).toBe(0)
	})

	it('lists sub-projects after their parent and shows both sides', async () => {
		const a = await newProject()
		const z = await newProject()
		const sub = await child(z)
		await service.updateProject(ctx, { project: sub, name: 'Sub' })
		const slugs = (await service.listProjects(ctx)).projects.map((p) => p.slug)
		expect(slugs.indexOf(sub)).toBe(slugs.indexOf(z) + 1)

		const parent = await service.projectOverview(ctx, { project: z })
		expect(parent.sub_projects).toEqual([
			{ slug: sub, name: 'Sub', description: '', status: 'active' },
		])
		expect(parent).not.toHaveProperty('parent')
		const own = await service.projectOverview(ctx, { project: sub })
		expect(own.parent).toEqual({ slug: z, name: z, description: '' })
		expect(own).not.toHaveProperty('sub_projects')
		const lone = await service.projectOverview(ctx, { project: a })
		expect(lone).not.toHaveProperty('sub_projects')

		await service.updateProject(ctx, { project: z, status: 'archived' })
		const after = (await service.listProjects(ctx)).projects
		expect(after.find((p) => p.slug === sub)?.status).toBe('active')
	})
})

describe('family search', () => {
	it('covers the parent or the sub-projects, never siblings', async () => {
		const parent = await newProject()
		const [one, two] = [await child(parent), await child(parent)]
		const other = await newProject()
		const word = `w${newId(8)}`
		for (const project of [parent, one, two, other, 'shared']) {
			await service.createDocument(ctx, { project, title: word })
		}
		const found = async (project: string, input: object = {}) =>
			(await service.search(ctx, { text: word, project, ...input })).results
				.map((r) => r.project)
				.sort()

		expect(await found(one)).toEqual([one, parent, 'shared'].sort())
		expect(await found(parent)).toEqual([parent, one, two, 'shared'].sort())
		expect(await found(one, { include_related: false })).toEqual(
			[one, 'shared'].sort(),
		)
		expect(await found(one, { include_shared: false })).toEqual(
			[one, parent].sort(),
		)

		await service.createFolder(ctx, { project: one, path: 'F' })
		await service.createDocument(ctx, {
			project: one,
			folder: 'F',
			title: word,
		})
		expect(await found(one, { folder: 'F' })).toEqual([one])

		await service.updateProject(ctx, { project: parent, status: 'archived' })
		expect(await found(one)).toContain(parent)
	})
})

describe('family relations', () => {
	const rows = async (project: string, target?: string) => {
		await service.createCollection(ctx, {
			project,
			name: 'C',
			fields: [
				{ name: 'Rel', type: 'relation', targetCollectionId: target },
				{ name: 'Note', type: 'text' },
			],
		})
		return service.createDocument(ctx, {
			project,
			collection: 'C',
			title: 'row',
		})
	}
	const doc = (project: string) =>
		service.createDocument(ctx, { project, title: 't' })

	it('points at the family and survives detaching', async () => {
		const parent = await newProject()
		const sub = await child(parent)
		const sibling = await child(parent)
		const [up, side, more] = [
			await doc(parent),
			await doc(sibling),
			await doc(parent),
		]
		const row = await rows(sub)
		const update = (version: number, properties: object) =>
			service.updateDocument(ctx, {
				id: row.id,
				base_version: version,
				properties,
			})
		await expectError(update(1, { Rel: [side.id] }), 'invalid_input')
		await update(1, { Rel: [up.id] })

		const down = await rows(parent)
		await service.updateDocument(ctx, {
			id: down.id,
			base_version: 1,
			properties: { Rel: [row.id] },
		})

		await service.updateProject(ctx, { project: sub, parent: '' })
		const noted = await update(2, { Note: 'still works' })
		expect(noted.properties).toMatchObject({ Rel: [up.id] })
		const table = await service.queryCollection(ctx, {
			project: sub,
			collection: noted.collection?.id,
		})
		expect(table.related).toEqual({ [up.id]: up.title })
		// Kept links stay valid, new ones to the old family don't
		await expectError(update(3, { Rel: [up.id, more.id] }), 'invalid_input')
		const own = await doc(sub)
		const added = await update(3, { Rel: [up.id, own.id] })
		expect(added.properties).toMatchObject({ Rel: [up.id, own.id] })
	})

	it('targets a collection in the family and keeps it after detaching', async () => {
		const parent = await newProject()
		const sub = await child(parent)
		const stranger = await newProject()
		const target = await service.createCollection(ctx, {
			project: parent,
			name: 'Target',
		})
		const far = await service.createCollection(ctx, {
			project: stranger,
			name: 'Far',
		})
		const made = await rows(sub, target.id)
		await expectError(rows(await child(parent), far.id), 'invalid_input')

		await service.updateProject(ctx, { project: sub, parent: '' })
		const current = await service.getCollection(ctx, {
			project: sub,
			collection: 'C',
		})
		const next = await service.updateCollection(ctx, {
			project: sub,
			collection: 'C',
			base_version: current.version,
			fields: [...current.fields, { name: 'More', type: 'text' }],
		})
		expect(next.fields[0]?.targetCollectionId).toBe(target.id)
		expect(made.version).toBe(1)
	})

	it('offers the family and shared to the web app', async () => {
		const parent = await newProject()
		const sub = await child(parent)
		const sibling = await child(parent)
		for (const project of [parent, sub, sibling]) {
			await service.createCollection(ctx, { project, name: 'K' })
			await doc(project)
		}
		const { documents } = await service.relationCandidates(ctx, {
			project: sub,
		})
		const from = new Set(documents.map((d) => d.project))
		expect(from).toContain(parent)
		expect(from).toContain(sub)
		expect(from).not.toContain(sibling)
		const { collections } = await service.relationTargets(ctx, {
			project: sub,
		})
		expect(collections.map((c) => c.project)).toEqual(
			expect.arrayContaining([sub, parent]),
		)
		expect(collections.map((c) => c.project)).not.toContain(sibling)
	})
})

describe('sub-projects over MCP', () => {
	it('creates, lists and searches them', async () => {
		await ok('create_project', { name: 'Family', template: false })
		await ok('create_project', {
			name: 'Family App',
			parent: 'family',
			template: false,
		})
		await ok('create_document', { project: 'family', title: 'xylophone' })
		const hits = await ok('search', {
			project: 'family-app',
			text: 'xylophone',
		})
		expect(hits.results[0].project).toBe('family')
		const none = await ok('search', {
			project: 'family-app',
			text: 'xylophone',
			include_related: false,
		})
		expect(none.results).toEqual([])
		const overview = await ok('get_project_overview', {
			project: 'family-app',
		})
		expect(overview.parent.slug).toBe('family')
		const bad = await tool('update_project', {
			project: 'family',
			parent: 'family-app',
		})
		expect(bad.data).toMatchObject({ error: 'invalid_input' })
		const detached = await ok('update_project', {
			project: 'family-app',
			parent: '',
		})
		expect(detached.parent).toBeNull()
	})
})
