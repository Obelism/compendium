import { env, exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { newId, type Context } from '../src/service/context'
import { ctx, expectError, newProject } from './helpers'
import { ok } from './mcp-client'

const web: Context = { ...ctx, source: 'web' }

const versions = async (id: string) =>
	(await service.listRevisions(ctx, { id })).revisions
		.map((r) => r.version)
		.reverse()

const doc = async (input: object = {}, by: Context = web) =>
	service.createDocument(by, {
		project: await newProject(),
		title: 'Doc',
		...input,
	})

const save = (id: string, version: number, by: Context = web) =>
	service.saveDocument(by, {
		id,
		base_version: version,
		body: `v${version + 1}`,
		autosave: true,
	})

// Makes a revision look `minutes` older than it is
const age = (id: string, version: number, minutes: number) =>
	env.DB.prepare(
		'UPDATE revisions SET created_at = ? WHERE document_id = ? AND version = ?',
	)
		.bind(new Date(Date.now() - minutes * 60_000).toISOString(), id, version)
		.run()

describe('autosave', () => {
	it('leaves the first version and the latest after rapid saves', async () => {
		const { id } = await doc()
		await save(id, 1)
		await save(id, 2)
		await save(id, 3)
		expect(await versions(id)).toEqual([1, 4])
		expect((await service.getDocument(ctx, { id })).version).toBe(4)
		await expectError(service.getRevision(ctx, { id, version: 2 }), 'not_found')
		await expectError(
			service.restoreRevision(web, { id, version: 3, base_version: 4 }),
			'not_found',
		)
		const restored = await service.restoreRevision(web, {
			id,
			version: 1,
			base_version: 4,
		})
		expect(restored.version).toBe(5)
	})

	it('keeps a revision made a window after the one before it', async () => {
		const { id } = await doc()
		await save(id, 1)
		await age(id, 1, 15)
		await age(id, 2, 5)
		await save(id, 2)
		await save(id, 3)
		expect(await versions(id)).toEqual([1, 2, 4])

		const near = await doc()
		await save(near.id, 1)
		await age(near.id, 1, 14.9)
		await age(near.id, 2, 5)
		await save(near.id, 2)
		expect(await versions(near.id)).toEqual([1, 3])
	})

	it('keeps the last state of a session when returning later', async () => {
		const { id } = await doc()
		await save(id, 1)
		await save(id, 2)
		const week = 7 * 24 * 60
		await age(id, 1, week + 9)
		await age(id, 3, week)
		await save(id, 3)
		expect(await versions(id)).toEqual([1, 3, 4])
		expect((await service.getRevision(ctx, { id, version: 3 })).body).toBe('v3')
	})

	it("keeps agents' and other authors' revisions", async () => {
		const { id } = await doc()
		await service.updateDocument(ctx, { id, base_version: 1, body: 'agent' })
		await save(id, 2)
		await save(id, 3, { ...web, author: 'someone else' })
		await save(id, 4)
		expect(await versions(id)).toEqual([1, 2, 3, 4, 5])
	})

	it('never thins on a save without the flag', async () => {
		const { id } = await doc()
		await service.saveDocument(web, { id, base_version: 1, title: 'a' })
		await service.saveDocument(web, {
			id,
			base_version: 2,
			title: 'b',
			autosave: false,
		})
		await service.updateDocument(web, {
			id,
			base_version: 3,
			title: 'c',
			autosave: true,
		})
		expect(await versions(id)).toEqual([1, 2, 3, 4])
	})

	it('refuses a stale save and removes nothing', async () => {
		const { id } = await doc()
		await save(id, 1)
		await expectError(save(id, 1), 'conflict')
		expect(await versions(id)).toEqual([1, 2])

		const results = await Promise.allSettled([save(id, 2), save(id, 2)])
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
		expect(await versions(id)).toEqual([1, 3])
	})

	it('is not reachable over MCP', async () => {
		const { id } = await doc()
		await save(id, 1)
		await ok('update_document', {
			id,
			base_version: 2,
			body: 'agent',
			autosave: true,
		})
		expect(await versions(id)).toEqual([1, 2, 3])
		const history = await ok('list_revisions', { id, limit: 1 })
		expect(history.revisions).toHaveLength(3)
	})
})

describe('recent', () => {
	const ids = async (limit = 100) =>
		(await service.recentDocuments(ctx, { limit })).documents.map((d) => d.id)

	it('lists the newest documents of active projects', async () => {
		const project = await newProject()
		await service.createFolder(ctx, { project, path: 'A/B' })
		const first = await service.createDocument(web, {
			project,
			folder: 'A/B',
			title: 'first',
		})
		await service.createCollection(ctx, { project, folder: 'A', name: 'C' })
		const row = await service.createDocument(ctx, {
			project,
			collection: 'C',
			title: 'row',
		})
		const gone = await service.createDocument(ctx, { project, title: 'gone' })
		await service.archiveDocument(ctx, { id: gone.id })
		const closed = await newProject()
		const hidden = await service.createDocument(ctx, {
			project: closed,
			title: 'hidden',
		})
		await service.updateProject(ctx, { project: closed, status: 'archived' })
		const sub = `s-${newId(8)}`
		await service.createProject(ctx, {
			name: sub,
			slug: sub,
			parent: project,
			template: false,
		})
		const child = await service.createDocument(ctx, {
			project: sub,
			title: 'child',
		})
		for (const [i, id] of [first.id, row.id, child.id].entries()) {
			await env.DB.prepare('UPDATE documents SET updated_at = ? WHERE id = ?')
				.bind(`2999-01-0${i + 1}T00:00:00.000Z`, id)
				.run()
		}

		const { documents } = await service.recentDocuments(ctx, {})
		expect(documents.slice(0, 3)).toMatchObject([
			{ id: child.id, project: sub, folder: null, collection: null },
			{ id: row.id, folder: 'A', collection: 'C', source: 'mcp' },
			{
				id: first.id,
				title: 'first',
				project,
				folder: 'A/B',
				collection: null,
				updated_at: '2999-01-01T00:00:00.000Z',
				updated_by: 'tester',
				source: 'web',
			},
		])
		const overview = await service.projectOverview(ctx, { project })
		expect(overview.recent).toMatchObject([
			{ id: row.id, source: 'mcp' },
			{ id: first.id, source: 'web' },
		])
		expect(await ids()).not.toContain(gone.id)
		expect(await ids()).not.toContain(hidden.id)
		expect(await ids(2)).toEqual([child.id, row.id])

		await service.updateProject(ctx, { project, status: 'archived' })
		expect(await ids()).toContain(child.id)
		expect(await ids()).not.toContain(first.id)
		await expectError(
			service.recentDocuments(ctx, { limit: 101 }),
			'invalid_input',
		)
	})
})

describe('backlinks', () => {
	it('finds body links and relation values only', async () => {
		const project = await newProject()
		const add = (input: object) =>
			service.createDocument(ctx, { project, title: 't', ...input })
		const target = await add({})
		// Every document id has this length, so no longer id can start with one
		expect(target.id).toHaveLength(12)
		const link = `[x](/d/${target.id})`
		await service.updateDocument(ctx, {
			id: target.id,
			base_version: 1,
			body: link,
		})
		await service.createFolder(ctx, { project, path: 'F' })
		const body = await add({ folder: 'F', body: link })
		await add({ body: `mentions ${target.id}` })
		const archived = await add({ body: link })
		await service.archiveDocument(ctx, { id: archived.id })
		await service.createCollection(ctx, {
			project,
			name: 'C',
			fields: [
				{ name: 'Rel', type: 'relation' },
				{ name: 'Note', type: 'text' },
			],
		})
		const related = await add({
			collection: 'C',
			properties: { Rel: [target.id] },
		})
		await add({ collection: 'C', properties: { Note: target.id } })
		await add({ collection: 'C', properties: { Note: `see ${target.id}` } })

		const result = await service.backlinks(ctx, { id: target.id })
		expect(result.truncated).toBe(false)
		expect(result.documents).toEqual([
			{
				id: related.id,
				title: 't',
				project,
				folder: null,
				collection: 'C',
			},
			{ id: body.id, title: 't', project, folder: 'F', collection: null },
		])
		await expectError(service.backlinks(ctx, { id: 'nope' }), 'not_found')
	})
})

describe('HTTP', () => {
	const api = async (path: string, init: RequestInit = {}) => {
		const res = await exports.default.fetch(`http://localhost/api${path}`, {
			...init,
			headers: {
				Host: 'localhost',
				Origin: 'http://localhost',
				'Content-Type': 'application/json',
			},
		})
		return { status: res.status, data: await res.json<object>() }
	}

	it('serves autosave, recent, backlinks, tree and a revision limit', async () => {
		const project = await newProject()
		const { id } = await service.createDocument(web, { project, title: 'Doc' })
		for (const version of [1, 2]) {
			const res = await api(`/documents/${id}`, {
				method: 'PATCH',
				body: JSON.stringify({
					base_version: version,
					body: 'x',
					autosave: true,
				}),
			})
			expect(res.status).toBe(200)
		}
		expect(await versions(id)).toEqual([1, 3])

		expect(
			(await api(`/documents/${id}/revisions?limit=1`)).data,
		).toMatchObject({
			revisions: [{ version: 3 }],
			truncated: true,
		})
		expect((await api(`/documents/${id}/backlinks`)).data).toEqual({
			documents: [],
			truncated: false,
		})
		expect((await api('/recent?limit=1')).data).toMatchObject({
			documents: [{ project: expect.any(String) }],
		})
		expect((await api('/recent?limit=0')).status).toBe(400)
		expect((await api(`/projects/${project}/tree`)).data).toMatchObject({
			documents: [{ id, updated_at: expect.any(String) }],
		})
	})
})

describe('expected user', () => {
	const post = (expected: string) =>
		exports.default.fetch('http://localhost/api/projects', {
			method: 'POST',
			headers: {
				Origin: 'http://localhost',
				'Content-Type': 'application/json',
				'X-Expected-User': encodeURIComponent(expected),
			},
			body: JSON.stringify({ name: 'Mine', slug: `p-${newId()}` }),
		})

	it('refuses a write typed by someone who is not signed in', async () => {
		const refused = await post('someone@example.com')
		expect(refused.status).toBe(401)
		expect(await refused.json()).toMatchObject({ error: 'other_user' })
		expect((await post('dev@example.com')).status).toBeLessThan(300)
	})
})
