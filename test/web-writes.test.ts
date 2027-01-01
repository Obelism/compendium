import { exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { newId, type Context } from '../src/service/context'
import { count, ctx, expectError, newProject } from './helpers'
import { rpc } from './mcp-client'

const web: Context = { ...ctx, source: 'web' }
const other: Context = { ...web, author: 'someone else' }

const create = async (input: object = {}, by: Context = web) =>
	service.createWebDocument(by, {
		project: await newProject(),
		title: 'Doc',
		...input,
	})

const token = () => newId(16)

const revisions = (id: string) =>
	count('SELECT COUNT(*) AS n FROM revisions WHERE document_id = ?', id)

describe('creating with an id', () => {
	it('uses it, and writes nothing when it is sent again', async () => {
		const id = newId()
		const first = await create({ id })
		expect(first).toMatchObject({ created: true, document: { id, version: 1 } })
		await service.saveDocument(web, { id, base_version: 1, title: 'Later' })

		const again = await create({ id, title: 'Other', body: 'other' })
		expect(again).toMatchObject({
			created: false,
			document: { id, title: 'Later', body: '', version: 2 },
		})
		expect(await revisions(id)).toBe(2)
	})

	it('returns it even when the request would now be refused', async () => {
		const id = newId()
		await create({ id })
		const again = await create({ id, project: 'gone', folder: 'gone' })
		expect(again.created).toBe(false)
	})

	it("says nothing about another author's document", async () => {
		const id = newId()
		await create({ id, body: 'secret' }, other)
		const refused = await create({ id }).catch((error: unknown) => error)
		expect(refused).toMatchObject({ code: 'invalid_input', details: {} })
		expect(String(refused)).not.toContain('secret')
		expect(await revisions(id)).toBe(1)
	})

	it('makes one document when sent twice at once', async () => {
		const project = await newProject()
		const id = newId()
		const input = { project, id, title: 'Doc', write_id: token() }
		const both = await Promise.all([
			service.createWebDocument(web, input),
			service.createWebDocument(web, input),
		])
		expect(both.map((r) => r.created).sort()).toEqual([false, true])
		expect(both.map((r) => r.document.id)).toEqual([id, id])
		expect(await revisions(id)).toBe(1)
	})

	it('refuses any other shape of id or token', async () => {
		for (const id of ['abc', 'ABCDEFGHIJKL', `${newId()}x`, "a'; DROP --"]) {
			await expectError(create({ id }), 'invalid_input')
		}
		await expectError(create({ write_id: 'short' }), 'invalid_input')
	})
})

describe('saving after a write', () => {
	const made = async () => {
		const first = token()
		const { document } = await create({ write_id: first })
		return { id: document.id, first }
	}
	const save = (id: string, version: number, input: object) =>
		service.saveDocument(web, { id, base_version: version, ...input })

	it('applies on top of the write with that token', async () => {
		const { id, first } = await made()
		const second = token()
		await save(id, 1, { title: 'Two', write_id: second, after_write_id: first })
		const doc = await save(id, 2, { title: 'Three', after_write_id: second })
		expect(doc).toMatchObject({ version: 3, title: 'Three' })
	})

	it('conflicts when someone else wrote that version', async () => {
		const { id } = await made()
		await service.updateDocument(ctx, { id, base_version: 1, title: 'Agent' })
		await expectError(
			save(id, 2, { title: 'Mine', after_write_id: token() }),
			'conflict',
		)
		expect((await service.getDocument(ctx, { id })).title).toBe('Agent')
		expect(await revisions(id)).toBe(2)
	})

	it('conflicts on a wrong token or a stale version', async () => {
		const { id, first } = await made()
		await expectError(
			save(id, 1, { title: 'No', after_write_id: token() }),
			'conflict',
		)
		// The write it follows has not arrived
		await expectError(
			save(id, 2, { title: 'No', after_write_id: first }),
			'conflict',
		)
		expect(await revisions(id)).toBe(1)
	})

	it('accepts a token used before, as a write of its own', async () => {
		const { id, first } = await made()
		const doc = await save(id, 1, { title: 'Two', write_id: first })
		expect(doc.version).toBe(2)
		expect(await revisions(id)).toBe(2)
	})

	it('writes once when the same save is sent twice at once', async () => {
		const { id } = await made()
		const input = { title: 'Two', write_id: token() }
		const both = await Promise.allSettled([
			save(id, 1, input),
			save(id, 1, input),
		])
		expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
		expect(await revisions(id)).toBe(2)
	})
})

describe('over HTTP and MCP', () => {
	const post = async (body: object) => {
		const res = await exports.default.fetch('http://localhost/api/documents', {
			method: 'POST',
			headers: {
				Host: 'localhost',
				Origin: 'http://localhost',
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(body),
		})
		return res.status
	}

	it('answers 201 and then 200', async () => {
		const body = { project: await newProject(), title: 'Doc', id: newId() }
		expect(await post(body)).toBe(201)
		expect(await post(body)).toBe(200)
	})

	it('leaves the MCP tools as they were', async () => {
		const { tools } = (await rpc('tools/list')) as {
			tools: { name: string; inputSchema: { properties: object } }[]
		}
		for (const { inputSchema } of tools) {
			const names = Object.keys(inputSchema.properties)
			expect(names).not.toContain('write_id')
			expect(names).not.toContain('after_write_id')
		}
		const create = tools.find((t) => t.name === 'create_document')
		expect(Object.keys(create?.inputSchema.properties ?? {})).not.toContain(
			'id',
		)
	})
})
