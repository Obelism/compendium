import { Hono, type Context as HonoContext } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { GUIDES } from '../guides'
import * as service from '../service'
import type { Context } from '../service/context'
import { fail } from '../service/errors'
import { MAX_REQUEST_BYTES } from '../service/limits'
import type { AppEnv } from './types'

export const api = new Hono<AppEnv>()

api.use(
	'*',
	bodyLimit({
		maxSize: MAX_REQUEST_BYTES,
		onError: (c) =>
			c.json({ error: 'too_large', message: 'Request is too large' }, 413),
	}),
)

const ctx = (c: HonoContext<AppEnv>): Context => ({
	db: c.env.DB,
	author: c.get('user'),
	source: 'web',
})

async function body(c: HonoContext<AppEnv>): Promise<Record<string, unknown>> {
	const value: unknown = await c.req.json().catch(() => null)
	if (!value || typeof value !== 'object' || Array.isArray(value)) {
		return fail('invalid_input', 'Expected a JSON object')
	}
	return value as Record<string, unknown>
}

// Path parameters win over body fields of the same name
const input = async (c: HonoContext<AppEnv>) => ({
	...(await body(c)),
	...c.req.param(),
})

const num = (value: string | undefined) =>
	value === undefined ? undefined : Number(value)

api.get('/me', (c) =>
	c.json({
		user: c.get('user'),
		instance: c.env.INSTANCE_NAME,
		// Only Access has a session to sign out of
		auth: c.env.AUTH_MODE === 'trusted' ? 'trusted' : 'access',
	}),
)

api.get('/guides', (c) => c.json({ guides: GUIDES }))

api.get('/settings/template', async (c) =>
	c.json(await service.getTemplate(ctx(c))),
)
api.put('/settings/template', async (c) =>
	c.json(await service.updateTemplate(ctx(c), await body(c))),
)

api.put('/settings/logo', async (c) =>
	c.json(await service.updateLogo(ctx(c), await body(c))),
)

api.get('/sync', async (c) =>
	c.json(await service.syncSnapshot(ctx(c), c.req.query())),
)
api.post('/sync/documents', async (c) =>
	c.json(await service.syncDocuments(ctx(c), await body(c))),
)

api.get('/projects', async (c) => c.json(await service.listProjects(ctx(c))))
api.post('/projects', async (c) =>
	c.json(await service.createProject(ctx(c), await body(c)), 201),
)
api.get('/projects/:project', async (c) =>
	c.json(await service.projectOverview(ctx(c), c.req.param())),
)
api.patch('/projects/:project', async (c) =>
	c.json(await service.updateProject(ctx(c), await input(c))),
)
api.get('/projects/:project/relation-targets', async (c) =>
	c.json(await service.relationTargets(ctx(c), c.req.param())),
)
api.get('/projects/:project/relation-candidates', async (c) =>
	c.json(
		await service.relationCandidates(ctx(c), {
			...c.req.query(),
			...c.req.param(),
		}),
	),
)
api.get('/projects/:project/tree', async (c) =>
	c.json(await service.projectTree(ctx(c), c.req.param())),
)

api.post('/projects/:project/folders', async (c) =>
	c.json(await service.createFolder(ctx(c), await input(c)), 201),
)
api.patch('/projects/:project/folders/:folder', async (c) =>
	c.json(await service.updateFolder(ctx(c), await input(c))),
)
api.delete('/projects/:project/folders/:folder', async (c) =>
	c.json(await service.deleteFolder(ctx(c), c.req.param())),
)

api.post('/projects/:project/collections', async (c) =>
	c.json(await service.createCollection(ctx(c), await input(c)), 201),
)
api.get('/projects/:project/collections/:collection', async (c) =>
	c.json(await service.getCollection(ctx(c), c.req.param())),
)
api.patch('/projects/:project/collections/:collection', async (c) =>
	c.json(await service.updateCollection(ctx(c), await input(c))),
)
api.delete('/projects/:project/collections/:collection', async (c) =>
	c.json(await service.deleteCollection(ctx(c), c.req.param())),
)
api.post('/projects/:project/collections/:collection/query', async (c) =>
	c.json(await service.queryCollection(ctx(c), await input(c))),
)

api.get('/recent', async (c) =>
	c.json(
		await service.recentDocuments(ctx(c), {
			limit: num(c.req.query('limit')),
		}),
	),
)

api.get('/search', async (c) => {
	const { q, include_shared, include_related, limit, ...query } = c.req.query()
	return c.json(
		await service.search(ctx(c), {
			...query,
			text: q ?? '',
			include_shared: include_shared !== 'false',
			include_related: include_related !== 'false',
			limit: num(limit),
			tags: c.req.queries('tag'),
		}),
	)
})

api.get('/documents', async (c) => {
	const query = c.req.query()
	return c.json(
		await service.listDocuments(ctx(c), {
			...query,
			archived: query.archived === 'true',
			limit: num(query.limit),
		}),
	)
})
api.post('/documents', async (c) => {
	const { created, document } = await service.createWebDocument(
		ctx(c),
		await body(c),
	)
	return c.json(document, created ? 201 : 200)
})
api.get('/documents/:id', async (c) =>
	c.json(await service.getDocument(ctx(c), c.req.param())),
)
api.patch('/documents/:id', async (c) =>
	c.json(await service.saveDocument(ctx(c), await input(c))),
)
api.post('/documents/:id/move', async (c) =>
	c.json(await service.moveDocument(ctx(c), await input(c))),
)
api.post('/documents/:id/archive', async (c) =>
	c.json(await service.archiveDocument(ctx(c), c.req.param())),
)
api.post('/documents/:id/restore', async (c) =>
	c.json(await service.restoreDocument(ctx(c), c.req.param())),
)
api.get('/documents/:id/backlinks', async (c) =>
	c.json(await service.backlinks(ctx(c), c.req.param())),
)
api.get('/documents/:id/revisions', async (c) =>
	c.json(
		await service.listRevisions(ctx(c), {
			...c.req.param(),
			limit: num(c.req.query('limit')),
		}),
	),
)
api.get('/documents/:id/revisions/:version', async (c) =>
	c.json(
		await service.getRevision(ctx(c), {
			id: c.req.param('id'),
			version: num(c.req.param('version')),
		}),
	),
)
api.post('/documents/:id/revisions/:version/restore', async (c) =>
	c.json(
		await service.restoreRevision(ctx(c), {
			...(await body(c)),
			id: c.req.param('id'),
			version: num(c.req.param('version')),
		}),
	),
)

api.all('*', (c) =>
	c.json({ error: 'not_found', message: 'No such endpoint' }, 404),
)
