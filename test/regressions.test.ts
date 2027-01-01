import { env } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { ctx, expectError, newProject } from './helpers'

async function collection(
	project: string,
	name: string,
	fields: Record<string, unknown>[],
) {
	return service.createCollection(ctx, { project, name, fields })
}

describe('partial folder updates', () => {
	it('keeps a concurrent rename and move', async () => {
		const project = await newProject()
		const a = await service.createFolder(ctx, { project, path: 'a' })
		await service.createFolder(ctx, { project, path: 'b' })
		await Promise.all([
			service.updateFolder(ctx, { project, folder: a.id, name: 'renamed' }),
			service.updateFolder(ctx, { project, folder: a.id, parent: 'b' }),
			service.updateFolder(ctx, { project, folder: a.id, description: 'why' }),
		])
		const overview = await service.projectOverview(ctx, { project })
		expect(overview.folders.find((f) => f.id === a.id)).toMatchObject({
			path: 'b/renamed',
			description: 'why',
		})
	})
})

describe('collection schema versions', () => {
	it('needs a current base_version to change fields', async () => {
		const project = await newProject()
		const made = await collection(project, 'C', [{ name: 'A', type: 'text' }])
		expect(made).toMatchObject({ version: 1 })
		const update = (input: Record<string, unknown>) =>
			service.updateCollection(ctx, { project, collection: 'C', ...input })
		await expectError(update({ fields: [] }), 'invalid_input')
		const next = await update({ base_version: 1, fields: made.fields })
		expect(next).toMatchObject({ version: 2 })
		await expect(update({ base_version: 1, fields: [] })).rejects.toMatchObject(
			{
				code: 'conflict',
				details: { current_version: 2 },
			},
		)
		await update({ description: 'no version needed without fields' })
	})

	it('refuses options with line breaks and keeps commas', async () => {
		const project = await newProject()
		const make = (name: string, option: string) =>
			collection(project, name, [
				{ name: 'S', type: 'select', options: [option] },
			])
		await expectError(make('A', 'one\ntwo'), 'invalid_input')
		const made = await make('B', 'Yes, really')
		expect(made.fields[0]?.options).toEqual(['Yes, really'])
	})

	it('caps the serialized fields', async () => {
		const project = await newProject()
		const options = Array.from(
			{ length: 100 },
			(_, i) => `${i}${'€'.repeat(95)}`,
		)
		const fields = Array.from({ length: 30 }, (_, i) => ({
			name: `F${i}`,
			type: 'select',
			options,
		}))
		await expectError(collection(project, 'Big', fields), 'too_large')
		await collection(project, 'Small', [])
		await expectError(
			service.updateCollection(ctx, {
				project,
				collection: 'Small',
				base_version: 1,
				fields,
			}),
			'too_large',
		)
	})

	it('treats prototype names as ordinary fields, or refuses them', async () => {
		const project = await newProject()
		await expectError(
			collection(project, 'P', [{ name: '__proto__', type: 'text' }]),
			'invalid_input',
		)
		await collection(project, 'Q', [
			{ name: 'constructor', type: 'relation' },
			{ name: 'toString', type: 'text' },
		])
		const target = await service.createDocument(ctx, { project, title: 't' })
		const row = await service.createDocument(ctx, {
			project,
			collection: 'Q',
			title: 'row',
			properties: { toString: 'x' },
		})
		expect(Object.keys(row.properties ?? {})).toEqual(['toString'])
		const linked = await service.updateDocument(ctx, {
			id: row.id,
			base_version: 1,
			properties: { constructor: [target.id] },
		})
		expect(linked.related).toEqual({ [target.id]: 't' })
	})
})

describe('query cursors', () => {
	it('pages through long values that share a prefix', async () => {
		const project = await newProject()
		await collection(project, 'L', [{ name: 'Note', type: 'text' }])
		// The emoji straddles the truncation point
		const prefix = 'a'.repeat(199) + '😀' + 'b'.repeat(6000)
		const made: string[] = []
		for (let i = 0; i < 5; i++) {
			const row = await service.createDocument(ctx, {
				project,
				collection: 'L',
				title: `r${i}`,
				properties: { Note: `${prefix}${i}` },
			})
			made.push(row.id)
		}
		for (const direction of ['asc', 'desc']) {
			const seen: string[] = []
			let cursor: string | undefined
			do {
				const page = await service.queryCollection(ctx, {
					project,
					collection: 'L',
					sort: { field: 'Note', direction },
					limit: 2,
					cursor,
				})
				seen.push(...page.rows.map((r) => r.id))
				cursor = page.next_cursor
				expect(cursor?.length ?? 0).toBeLessThan(2000)
			} while (cursor && seen.length < 20)
			expect(seen.sort()).toEqual([...made].sort())
		}
	})

	it('caps the bodies of a query and flags the rows left out', async () => {
		const project = await newProject()
		await collection(project, 'B', [])
		for (const [title, size] of [
			['a', 150_000],
			['b', 150_000],
			['c', 10],
		] as const) {
			await service.createDocument(ctx, {
				project,
				collection: 'B',
				title,
				body: 'x'.repeat(size),
			})
		}
		const { rows } = await service.queryCollection(ctx, {
			project,
			collection: 'B',
			sort: { field: 'title' },
			include_body: true,
		})
		expect(rows.map((r) => [r.title, r.body?.length, r.body_cut])).toEqual([
			['a', 150_000, undefined],
			['b', undefined, true],
			['c', 10, undefined],
		])
	})
})

describe('document size', () => {
	const setup = async () => {
		const project = await newProject()
		await collection(
			project,
			'Wide',
			Array.from({ length: 20 }, (_, i) => ({ name: `T${i}`, type: 'text' })),
		)
		const properties = Object.fromEntries(
			Array.from({ length: 20 }, (_, i) => [`T${i}`, '€'.repeat(10_000)]),
		)
		return { project, properties, body: 'x'.repeat(500 * 1024) }
	}

	it('caps body and properties together on create and update', async () => {
		const { project, properties, body } = await setup()
		const create = (input: Record<string, unknown>) =>
			service.createDocument(ctx, {
				project,
				collection: 'Wide',
				title: 't',
				...input,
			})
		await expectError(create({ body, properties }), 'too_large')
		const row = await create({ body })
		await expectError(
			service.updateDocument(ctx, {
				id: row.id,
				base_version: 1,
				properties,
			}),
			'too_large',
		)
	})

	it('also applies when an oversized row is moved or archived', async () => {
		const { project } = await setup()
		const doc = await service.createDocument(ctx, { project, title: 't' })
		await env.DB.prepare('UPDATE documents SET body = ? WHERE id = ?')
			.bind('x'.repeat(1_100_000), doc.id)
			.run()
		await expectError(
			service.moveDocument(ctx, { id: doc.id, folder: '' }),
			'too_large',
		)
		await expectError(service.archiveDocument(ctx, { id: doc.id }), 'too_large')
	})
})

describe('restoring a revision after a move', () => {
	it('keeps the values of the current collection', async () => {
		const project = await newProject()
		await collection(project, 'One', [{ name: 'A', type: 'text' }])
		await collection(project, 'Two', [{ name: 'B', type: 'text' }])
		const row = await service.createDocument(ctx, {
			project,
			collection: 'One',
			title: 'first',
			properties: { A: 'from one' },
		})
		await service.moveDocument(ctx, { id: row.id, collection: 'Two' })
		await service.updateDocument(ctx, {
			id: row.id,
			base_version: 2,
			title: 'second',
			properties: { B: 'from two' },
		})
		const restored = await service.restoreRevision(ctx, {
			id: row.id,
			version: 1,
			base_version: 3,
		})
		expect(restored).toMatchObject({
			title: 'first',
			properties: { B: 'from two' },
		})
		const back = await service.moveDocument(ctx, {
			id: row.id,
			collection: 'One',
		})
		expect(back.properties).toEqual({ A: 'from one' })
	})

	it('restores and clears values of the same collection', async () => {
		const project = await newProject()
		await collection(project, 'One', [
			{ name: 'A', type: 'text' },
			{ name: 'B', type: 'text' },
		])
		const row = await service.createDocument(ctx, {
			project,
			collection: 'One',
			title: 't',
			properties: { A: 'old' },
		})
		await service.updateDocument(ctx, {
			id: row.id,
			base_version: 1,
			properties: { A: 'new', B: 'added' },
		})
		const restored = await service.restoreRevision(ctx, {
			id: row.id,
			version: 1,
			base_version: 2,
		})
		expect(restored.properties).toEqual({ A: 'old' })
	})
})

describe('tags', () => {
	it('match and deduplicate beyond ASCII', async () => {
		const project = await newProject()
		const doc = await service.createDocument(ctx, {
			project,
			title: 'quetzal',
			tags: ['Été', 'ÉTÉ', 'e\u0301te\u0301', 'Ölands'],
		})
		expect(doc.tags).toHaveLength(2)
		for (const tag of ['été', 'ÉTÉ', 'ölands']) {
			const { results } = await service.search(ctx, {
				text: 'quetzal',
				project,
				tags: [tag],
			})
			expect(
				results.map((r) => r.id),
				tag,
			).toEqual([doc.id])
		}
		const none = await service.search(ctx, {
			text: 'quetzal',
			project,
			tags: ['ete'],
		})
		expect(none.results).toEqual([])
	})
})
