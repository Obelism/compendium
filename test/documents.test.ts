import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { count, ctx, expectError, newProject } from './helpers'

const revisions = (id: string) =>
	count('SELECT COUNT(*) AS n FROM revisions WHERE document_id = ?', id)

const found = async (text: string, project: string) =>
	(await service.search(ctx, { text, project })).results.map((r) => r.id)

describe('versions', () => {
	it('writes a revision per version and rejects a stale update', async () => {
		const project = await newProject()
		const doc = await service.createDocument(ctx, {
			project,
			title: 'Doc',
			body: 'alpha',
		})
		await service.updateDocument(ctx, {
			id: doc.id,
			base_version: 1,
			body: 'beta',
		})
		await expect(
			service.updateDocument(ctx, {
				id: doc.id,
				base_version: 1,
				body: 'gamma',
			}),
		).rejects.toMatchObject({
			code: 'conflict',
			details: { current_version: 2 },
		})
		expect((await service.getDocument(ctx, { id: doc.id })).body).toBe('beta')
		expect(await revisions(doc.id)).toBe(2)
		expect(await found('gamma', project)).toEqual([])
		expect(await found('alpha', project)).toEqual([])
		expect(await found('beta', project)).toEqual([doc.id])
	})

	it('lets exactly one of two racing updates land, with no trace of the other', async () => {
		const project = await newProject()
		const doc = await service.createDocument(ctx, { project, title: 'Race' })
		const attempts = ['walrus', 'narwhal', 'manatee', 'dugong']
		const results = await Promise.allSettled(
			attempts.map((body) =>
				service.updateDocument(ctx, { id: doc.id, base_version: 1, body }),
			),
		)
		const won = results.flatMap((r, i) =>
			r.status === 'fulfilled' ? [attempts[i] as string] : [],
		)
		expect(won).toHaveLength(1)
		for (const result of results) {
			if (result.status === 'rejected') {
				expect(result.reason).toMatchObject({
					code: 'conflict',
					details: { current_version: 2 },
				})
			}
		}
		expect(await revisions(doc.id)).toBe(2)
		for (const word of attempts) {
			expect(await found(word, project)).toEqual(
				word === won[0] ? [doc.id] : [],
			)
		}
	})

	it('applies exact edits only when each matches once', async () => {
		const project = await newProject()
		const doc = await service.createDocument(ctx, {
			project,
			title: 'E',
			body: 'one two two',
		})
		const edit = (edits: unknown) =>
			service.updateDocument(ctx, { id: doc.id, base_version: 1, edits })
		await expectError(edit([{ old: 'three', new: '' }]), 'edit_no_match')
		await expectError(edit([{ old: 'two', new: '' }]), 'edit_not_unique')
		const done = await edit([
			{ old: 'one', new: '$& 1' },
			{ old: 'two two', new: '2' },
		])
		expect(done.body).toBe('$& 1 2')
	})

	it('archives, restores and restores a revision as new versions', async () => {
		const project = await newProject()
		const doc = await service.createDocument(ctx, {
			project,
			title: 'Lifecycle',
			body: 'original',
		})
		await service.updateDocument(ctx, {
			id: doc.id,
			base_version: 1,
			body: 'changed',
		})
		const archived = await service.archiveDocument(ctx, { id: doc.id })
		expect(archived.archived_at).toBeTruthy()
		expect(await found('changed', project)).toEqual([])
		const list = await service.listDocuments(ctx, { project, archived: true })
		expect(list.documents.map((d) => d.id)).toEqual([doc.id])
		await service.restoreDocument(ctx, { id: doc.id })

		const restored = await service.restoreRevision(ctx, {
			id: doc.id,
			version: 1,
			base_version: 4,
		})
		expect(restored).toMatchObject({ version: 5, body: 'original' })
		expect(await revisions(doc.id)).toBe(5)
	})

	it('rejects an oversized body', async () => {
		const project = await newProject()
		await expectError(
			service.createDocument(ctx, {
				project,
				title: 'Big',
				body: 'é'.repeat(300_000),
			}),
			'too_large',
		)
	})

	it('pages documents with a cursor', async () => {
		const project = await newProject()
		for (let i = 0; i < 5; i++) {
			await service.createDocument(ctx, { project, title: `d${i}` })
		}
		const seen: string[] = []
		let cursor: string | undefined
		do {
			const page = await service.listDocuments(ctx, {
				project,
				limit: 2,
				cursor,
			})
			seen.push(...page.documents.map((d) => d.title))
			cursor = page.next_cursor
		} while (cursor)
		expect(seen.sort()).toEqual(['d0', 'd1', 'd2', 'd3', 'd4'])
	})
})

describe('search', () => {
	it('takes the snippet from the text, also when only the title matches', async () => {
		const project = await newProject()
		await service.createDocument(ctx, {
			project,
			title: 'Wombat',
			body: 'About an animal.',
		})
		const { results } = await service.search(ctx, { text: 'wombat', project })
		expect(results[0]?.snippet).toBe('About an animal.')
	})

	it('takes the snippet from a property or tag that matched instead', async () => {
		const project = await newProject()
		await service.createCollection(ctx, {
			project,
			name: 'Rows',
			fields: [{ name: 'Owner', type: 'text' }],
		})
		await service.createDocument(ctx, {
			project,
			collection: 'Rows',
			title: 'Row',
			body: 'See [the notes].',
			tags: ['marsupial'],
			properties: { Owner: 'Numbat' },
		})
		const snippet = async (text: string) =>
			(await service.search(ctx, { text, project })).results[0]?.snippet
		expect(await snippet('numbat')).toContain('[Numbat]')
		expect(await snippet('marsupial')).toBe('[marsupial]')
		expect(await snippet('row')).toBe('See [the notes].')
		expect(await snippet('notes')).toBe('See [the [notes]].')
	})

	it('never fails on hostile input', async () => {
		const project = await newProject()
		await service.createDocument(ctx, {
			project,
			title: 'Quote "safe" AND co',
		})
		const inputs = [
			'"',
			'""',
			'(',
			'a AND',
			'NOT',
			'OR OR',
			'NEAR(',
			'title:x',
			'col : y',
			'*',
			'^a',
			'-',
			"'; DROP TABLE documents; --",
			'a'.repeat(500),
			'💥',
			'\u0000',
			'_',
			'é" OR "',
			'{title body}: x',
			'\u0301',
		]
		for (const text of inputs) {
			await expect(
				service.search(ctx, { text, project }),
				JSON.stringify(text),
			).resolves.toHaveProperty('results')
		}
		expect((await service.search(ctx, { text: '"safe AND' })).results).toEqual(
			expect.any(Array),
		)
	})

	it('scopes by project, shared, folder subtree, collection and tags', async () => {
		const project = await newProject()
		const elsewhere = await newProject()
		await service.createFolder(ctx, { project, path: 'top/sub' })
		await service.createCollection(ctx, {
			project,
			folder: 'top',
			name: 'Rows',
			fields: [{ name: 'Kind', type: 'select', options: ['Quokka'] }],
		})
		const make = (input: Record<string, unknown>) =>
			service.createDocument(ctx, { project, title: 'platypus', ...input })
		const deep = await make({ folder: 'top/sub', tags: ['Blue'] })
		const row = await make({
			collection: 'Rows',
			properties: { Kind: 'Quokka' },
		})
		const root = await make({})
		const shared = await make({ project: 'shared' })
		const other = await make({ project: elsewhere })

		const ids = async (input: Record<string, unknown>) =>
			(await service.search(ctx, { text: 'platyp', project, ...input })).results
				.map((r) => r.id)
				.sort()
		expect(await ids({})).toEqual([deep.id, row.id, root.id, shared.id].sort())
		expect(await ids({ include_shared: false })).not.toContain(shared.id)
		expect(await ids({ folder: 'top' })).toEqual([deep.id, row.id].sort())
		expect(await ids({ collection: 'Rows' })).toEqual([row.id])
		expect(await ids({ tags: ['blue'] })).toEqual([deep.id])
		expect(await ids({})).not.toContain(other.id)
		expect(await found('quokka', project)).toEqual([row.id])
	})
})

describe('query_collection', () => {
	const setup = async () => {
		const project = await newProject()
		await service.createCollection(ctx, {
			project,
			name: 'Q',
			fields: [
				{ name: 'N', type: 'number' },
				{ name: 'Day', type: 'date' },
				{ name: 'S', type: 'select', options: ['A', 'B'] },
				{ name: 'M', type: 'multi_select', options: ['x', 'y'] },
				{ name: 'Done', type: 'checkbox' },
			],
		})
		const rows = [
			['r1', { N: 3, Day: '2026-01-01', S: 'A', M: ['x'], Done: true }],
			['r2', { N: 1, Day: '2026-03-01', S: 'B', M: ['x', 'y'] }],
			['r3', { N: 2, S: 'A' }],
			['r4', {}],
		] as const
		for (const [title, properties] of rows) {
			await service.createDocument(ctx, {
				project,
				collection: 'Q',
				title,
				properties,
				body: `body of ${title}`,
			})
		}
		const titles = async (input: Record<string, unknown>) =>
			(
				await service.queryCollection(ctx, {
					project,
					collection: 'Q',
					sort: { field: 'title' },
					...input,
				})
			).rows.map((r) => r.title)
		const where = (field: string, op: string, value?: unknown) =>
			titles({ filters: [{ field, op, value }] })
		return { project, titles, where }
	}

	it('filters by every operator', async () => {
		const { where } = await setup()
		expect(await where('S', 'eq', 'a')).toEqual(['r1', 'r3'])
		expect(await where('S', 'neq', 'A')).toEqual(['r2', 'r4'])
		expect(await where('title', 'contains', 'R2')).toEqual(['r2'])
		expect(await where('M', 'contains', 'y')).toEqual(['r2'])
		expect(await where('S', 'in', ['B'])).toEqual(['r2'])
		expect(await where('Day', 'before', '2026-02-01')).toEqual(['r1'])
		expect(await where('N', 'after', 1)).toEqual(['r1', 'r3'])
		expect(await where('Day', 'is_empty')).toEqual(['r3', 'r4'])
		expect(await where('Day', 'is_empty', false)).toEqual(['r1', 'r2'])
		expect(await where('Done', 'eq', true)).toEqual(['r1'])
		await expectError(where('S', 'eq', 'C'), 'invalid_input')
		await expectError(where('title', 'before', 'x'), 'invalid_input')
		await expectError(where('Zzz', 'eq', 1), 'invalid_input')
	})

	it('sorts with empties last and pages with a cursor', async () => {
		const { project, titles } = await setup()
		expect(await titles({ sort: { field: 'N' } })).toEqual([
			'r2',
			'r3',
			'r1',
			'r4',
		])
		expect(await titles({ sort: { field: 'N', direction: 'desc' } })).toEqual([
			'r1',
			'r3',
			'r2',
			'r4',
		])
		const first = await service.queryCollection(ctx, {
			project,
			collection: 'Q',
			sort: { field: 'N' },
			limit: 3,
		})
		expect(first).toMatchObject({ total: 4, truncated: true })
		expect(first.rows[0]).not.toHaveProperty('body')
		const second = await service.queryCollection(ctx, {
			project,
			collection: 'Q',
			sort: { field: 'N' },
			limit: 3,
			cursor: first.next_cursor,
			include_body: true,
		})
		expect(second.rows.map((r) => r.body)).toEqual(['body of r4'])
		expect(second.truncated).toBe(false)
	})
})
