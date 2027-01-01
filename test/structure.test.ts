import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { ctx, expectError, newProject } from './helpers'

describe('projects', () => {
	it('seeds the shared project and refuses to archive it', async () => {
		const { projects } = await service.listProjects(ctx)
		expect(projects).toContainEqual(
			expect.objectContaining({ slug: 'shared', name: 'Shared' }),
		)
		await expectError(
			service.updateProject(ctx, { project: 'shared', status: 'archived' }),
			'forbidden',
		)
	})

	it('creates the template only when asked', async () => {
		const overview = await service.projectOverview(ctx, {
			project: await newProject(true),
		})
		expect(overview.folders.map((f) => f.name)).toEqual([
			'Strategy',
			'Research',
			'Design',
			'Architecture',
			'Operations',
		])
		expect(overview.folders.every((f) => f.description)).toBe(true)
		expect(overview.collections.map((c) => c.name)).toEqual([
			'Decisions',
			'Resources',
		])
		const empty = await service.projectOverview(ctx, {
			project: await newProject(),
		})
		expect(empty.folders).toEqual([])
		expect(empty.collections).toEqual([])
	})

	it('refuses a duplicate slug', async () => {
		const slug = await newProject()
		await expectError(
			service.createProject(ctx, { name: 'Again', slug }),
			'name_taken',
		)
	})
})

describe('folders', () => {
	it('creates missing parents and refuses duplicates case-insensitively', async () => {
		const project = await newProject()
		const made = await service.createFolder(ctx, { project, path: 'Ärch/Data' })
		expect(made.path).toBe('Ärch/Data')
		await expectError(
			service.createFolder(ctx, { project, path: 'ärch' }),
			'name_taken',
		)
		await expectError(
			service.createFolder(ctx, { project, path: 'ÄRCH/data' }),
			'name_taken',
		)
		const sibling = await service.createFolder(ctx, {
			project,
			path: 'ärch/Other',
		})
		await expectError(
			service.updateFolder(ctx, {
				project,
				folder: sibling.id,
				name: 'DATA',
			}),
			'name_taken',
		)
	})

	it('limits depth on create and move', async () => {
		const project = await newProject()
		const eight = 'a/b/c/d/e/f/g/h'
		await service.createFolder(ctx, { project, path: eight })
		await expectError(
			service.createFolder(ctx, { project, path: `${eight}/i` }),
			'too_deep',
		)
		await service.createFolder(ctx, { project, path: 'x/y' })
		await expectError(
			service.updateFolder(ctx, {
				project,
				folder: 'x',
				parent: 'a/b/c/d/e/f/g',
			}),
			'too_deep',
		)
		const moved = await service.updateFolder(ctx, {
			project,
			folder: 'x',
			parent: 'a/b/c/d/e/f',
		})
		expect(moved.path).toBe('a/b/c/d/e/f/x')
	})

	it('refuses cycles, also when two moves race', async () => {
		const project = await newProject()
		await service.createFolder(ctx, { project, path: 'a/b' })
		await expectError(
			service.updateFolder(ctx, { project, folder: 'a', parent: 'a/b' }),
			'cycle',
		)
		await expectError(
			service.updateFolder(ctx, { project, folder: 'a', parent: 'a' }),
			'cycle',
		)

		const one = await service.createFolder(ctx, { project, path: 'one' })
		const two = await service.createFolder(ctx, { project, path: 'two' })
		const results = await Promise.allSettled([
			service.updateFolder(ctx, { project, folder: one.id, parent: two.id }),
			service.updateFolder(ctx, { project, folder: two.id, parent: one.id }),
		])
		expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1)
	})

	it('keeps a parent in the same project', async () => {
		const a = await newProject()
		const b = await newProject()
		const folder = await service.createFolder(ctx, { project: a, path: 'a' })
		await expectError(
			service.createFolder(ctx, { project: b, parent: folder.id, path: 'x' }),
			'not_found',
		)
	})

	it('deletes only empty folders, counting archived documents', async () => {
		const project = await newProject()
		await service.createFolder(ctx, { project, path: 'docs' })
		const doc = await service.createDocument(ctx, {
			project,
			folder: 'docs',
			title: 'Old',
		})
		await service.archiveDocument(ctx, { id: doc.id })
		await expect(
			service.deleteFolder(ctx, { project, folder: 'docs' }),
		).rejects.toThrow(
			'Folder "docs" still holds 1 archived page. First move its pages elsewhere, and move or delete its folders and collections. Archiving a page leaves it in its folder.',
		)
		await service.createFolder(ctx, { project, path: 'docs/a' })
		await service.createFolder(ctx, { project, path: 'docs/b' })
		await expect(
			service.deleteFolder(ctx, { project, folder: 'docs' }),
		).rejects.toThrow(
			'still holds 2 folders and 1 archived page. First move its pages elsewhere, and move or delete its folders and collections.',
		)
		await service.deleteFolder(ctx, { project, folder: 'docs/a' })
		await service.deleteFolder(ctx, { project, folder: 'docs/b' })
		await service.moveDocument(ctx, { id: doc.id, folder: '' })
		await service.deleteFolder(ctx, { project, folder: 'docs' })
	})
})

describe('collections', () => {
	const setup = async () => {
		const project = await newProject()
		const collection = await service.createCollection(ctx, {
			project,
			name: 'Tasks',
			fields: [
				{ name: 'State', type: 'select', options: ['Open', 'Done'] },
				{ name: 'Note', type: 'text' },
			],
		})
		const row = await service.createDocument(ctx, {
			project,
			collection: 'Tasks',
			title: 'First',
			properties: { state: 'open', Note: 'remember zebras' },
		})
		return { project, collection, row }
	}

	it('keeps data when a field is renamed', async () => {
		const { project, collection, row } = await setup()
		const [state, note] = collection.fields
		await service.updateCollection(ctx, {
			project,
			collection: 'Tasks',
			base_version: 1,
			fields: [state, { ...note, name: 'Memo' }],
		})
		const doc = await service.getDocument(ctx, { id: row.id })
		expect(doc.properties).toEqual({ State: 'Open', Memo: 'remember zebras' })
	})

	it('refuses to hide values without force and restores them after', async () => {
		const { project, collection, row } = await setup()
		const [state, note] = collection.fields
		const attempts = [
			[note],
			[{ ...state, options: ['Done'] }, note],
			[state, { ...note, type: 'number' }],
		]
		for (const fields of attempts) {
			await expect(
				service.updateCollection(ctx, {
					project,
					collection: 'Tasks',
					base_version: 1,
					fields,
				}),
			).rejects.toMatchObject({
				code: 'in_use',
				details: { losses: [expect.objectContaining({ documents: 1 })] },
			})
		}
		// Removing an unused option is fine
		await service.updateCollection(ctx, {
			project,
			collection: 'Tasks',
			base_version: 1,
			fields: [{ ...state, options: ['Open'] }, note],
		})

		await service.updateCollection(ctx, {
			project,
			collection: 'Tasks',
			base_version: 2,
			fields: [state],
			force: true,
		})
		expect((await service.getDocument(ctx, { id: row.id })).properties).toEqual(
			{ State: 'Open' },
		)
		const hidden = await service.search(ctx, { text: 'zebras', project })
		expect(hidden.results).toEqual([])
	})

	it('validates properties and lists what is valid', async () => {
		const { project } = await setup()
		const create = (properties: Record<string, unknown>) =>
			service.createDocument(ctx, {
				project,
				collection: 'Tasks',
				title: 'x',
				properties,
			})
		await expect(create({ Nope: 1 })).rejects.toThrow(/Valid: State, Note/)
		await expect(create({ State: 'Later' })).rejects.toThrow(/Open, Done/)
		await expectError(create({ Note: 5 }), 'invalid_input')
	})

	it('validates dates, urls and relations', async () => {
		const project = await newProject()
		await service.createCollection(ctx, {
			project,
			name: 'People',
			fields: [],
		})
		const person = await service.createDocument(ctx, {
			project,
			collection: 'People',
			title: 'Someone',
		})
		const people = await service.getCollection(ctx, {
			project,
			collection: 'People',
		})
		await service.createCollection(ctx, {
			project,
			name: 'Items',
			fields: [
				{ name: 'When', type: 'date' },
				{ name: 'Link', type: 'url' },
				{ name: 'Who', type: 'relation', targetCollectionId: people.id },
			],
		})
		const other = await service.createDocument(ctx, { project, title: 'Loose' })
		const create = (properties: Record<string, unknown>) =>
			service.createDocument(ctx, {
				project,
				collection: 'Items',
				title: 'x',
				properties,
			})
		await expectError(create({ When: '2026-02-30' }), 'invalid_input')
		await expectError(create({ Link: 'javascript:alert(1)' }), 'invalid_input')
		await expectError(create({ Who: [other.id] }), 'invalid_input')
		const ok = await create({ When: '2026-02-28', Who: [person.id] })
		expect(ok.related).toEqual({ [person.id]: 'Someone' })
		await expectError(
			service.deleteCollection(ctx, { project, collection: 'People' }),
			'in_use',
		)
	})

	it('deletes only empty collections', async () => {
		const { project, row } = await setup()
		await service.archiveDocument(ctx, { id: row.id })
		await expectError(
			service.deleteCollection(ctx, { project, collection: 'Tasks' }),
			'not_empty',
		)
		await expect(
			service.deleteCollection(ctx, { project, collection: 'Tasks' }),
		).rejects.toThrow('still holds 1 archived row.')
		await service.moveDocument(ctx, { id: row.id, folder: '' })
		await service.deleteCollection(ctx, { project, collection: 'Tasks' })
	})

	it('keeps sibling names unique', async () => {
		const { project } = await setup()
		await expectError(
			service.createCollection(ctx, { project, name: 'tasks' }),
			'name_taken',
		)
		await expectError(
			service.createCollection(ctx, {
				project,
				name: 'Dup',
				fields: [
					{ name: 'A', type: 'text' },
					{ name: 'a', type: 'text' },
				],
			}),
			'invalid_input',
		)
	})
})
