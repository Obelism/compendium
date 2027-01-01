import { exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import { MAX_REQUEST_BYTES } from '../src/service/limits'
import { ok, post, rpc, tool } from './mcp-client'

describe('MCP', () => {
	it('describes itself and lists annotated tools', async () => {
		const init = await rpc('initialize', {
			protocolVersion: '2025-06-18',
			capabilities: {},
			clientInfo: { name: 'test', version: '1' },
		})
		expect(init.instructions).toContain('get_project_overview')
		const { tools } = (await rpc('tools/list')) as {
			tools: {
				name: string
				annotations: { readOnlyHint: boolean; destructiveHint: boolean }
			}[]
		}
		expect(tools.map((t) => t.name)).toEqual(
			expect.arrayContaining([
				'get_project_overview',
				'query_collection',
				'search',
				'update_document',
				'get_revision',
			]),
		)
		expect(tools).toHaveLength(22)
		const get = (name: string) => tools.find((t) => t.name === name)
		expect(get('search')?.annotations.readOnlyHint).toBe(true)
		expect(get('archive_document')?.annotations.destructiveHint).toBe(true)
	})

	it('runs the agent workflow', async () => {
		const project = 'mcp-demo'
		await ok('create_project', { name: 'MCP demo' })
		const overview = await ok('get_project_overview', { project })
		expect(overview.folders).toHaveLength(5)

		await ok('create_folder', { project, path: 'Architecture/Data' })
		const doc = await ok('create_document', {
			project,
			folder: 'Architecture/Data',
			title: 'Storage',
			body: 'We use a ledger.',
		})
		expect(doc).toMatchObject({ version: 1, folder: 'Architecture/Data' })
		expect(doc).not.toHaveProperty('body')

		const row = await ok('create_document', {
			project,
			collection: 'Decisions',
			title: 'Use a ledger',
			properties: {
				Status: 'accepted',
				Area: 'Architecture',
				Related: [doc.id],
			},
		})
		const query = await ok('query_collection', {
			project,
			collection: 'Decisions',
			filters: [{ field: 'Status', op: 'eq', value: 'Accepted' }],
		})
		expect(query.rows.map((r: { id: string }) => r.id)).toEqual([row.id])

		const hits = await ok('search', { project, text: 'ledger' })
		expect(hits.results).toHaveLength(2)

		await ok('update_document', {
			id: doc.id,
			base_version: 1,
			edits: [{ old: 'ledger', new: 'journal' }],
		})
		const stale = await tool('update_document', {
			id: doc.id,
			base_version: 1,
			body: 'x',
		})
		expect(stale.isError).toBe(true)
		expect(stale.data).toMatchObject({ error: 'conflict', current_version: 2 })

		expect((await ok('get_document', { id: doc.id })).body).toBe(
			'We use a journal.',
		)
		expect((await ok('list_revisions', { id: doc.id })).revisions).toHaveLength(
			2,
		)
		const first = await ok('get_revision', { id: doc.id, version: 1 })
		expect(first).toMatchObject({ source: 'mcp', body: 'We use a ledger.' })
	})

	it('gives every document its url', async () => {
		const project = 'mcp-urls'
		const created = await ok('create_project', { name: 'MCP urls' })
		expect(created).not.toHaveProperty('url')
		const address = (id: string) => `http://localhost/d/${id}`
		const doc = await ok('create_document', {
			project,
			folder: 'Architecture',
			title: 'Storage',
			body: 'We use a ledger.',
		})
		expect(doc.url).toBe(address(doc.id))
		const row = await ok('create_document', {
			project,
			collection: 'Decisions',
			title: 'Keep it',
		})
		expect((await ok('get_document', { id: doc.id })).url).toBe(address(doc.id))

		const { id } = doc
		const changes = [
			await ok('update_document', { id, base_version: 1, title: 'Stored' }),
			await ok('move_document', { id, folder: 'Strategy' }),
			await ok('archive_document', { id }),
			await ok('restore_document', { id }),
		]
		for (const changed of changes) expect(changed.url).toBe(address(id))

		const hits = await ok('search', { project, text: 'ledger' })
		expect(hits.results[0].url).toBe(address(doc.id))
		const list = await ok('list_documents', { project })
		expect(list.documents).toHaveLength(2)
		for (const item of list.documents) {
			expect(item.url).toBe(address(item.id))
		}
		const query = await ok('query_collection', {
			project,
			collection: 'Decisions',
		})
		expect(query.rows[0].url).toBe(address(row.id))
		expect(query.collection).not.toHaveProperty('url')

		const overview = await ok('get_project_overview', { project })
		expect(overview.recent).toHaveLength(2)
		for (const item of overview.recent) {
			expect(item.url).toBe(address(item.id))
		}
		expect(overview).not.toHaveProperty('url')
		expect(overview.project).not.toHaveProperty('url')
		expect(overview.folders[0]).not.toHaveProperty('url')
		expect(overview.collections[0]).not.toHaveProperty('url')

		const api = await exports.default.fetch(
			`http://localhost/api/documents/${doc.id}`,
			{ headers: { Host: 'localhost' } },
		)
		expect(await api.json()).not.toHaveProperty('url')
	})

	it('reports errors with stable codes', async () => {
		const missing = await tool('get_document', { id: 'nope' })
		expect(missing.data).toMatchObject({ error: 'not_found' })
		const invalid = await tool('create_project', {})
		expect(invalid.isError).toBe(true)
	})

	it('rejects oversized and malformed requests', async () => {
		expect((await post(' '.repeat(MAX_REQUEST_BYTES + 1))).status).toBe(413)
		expect((await post('{')).status).toBe(400)
	})
})
