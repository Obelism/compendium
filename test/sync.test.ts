import { env, exports } from 'cloudflare:workers'
import { describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { newId, type Context } from '../src/service/context'
import { ServiceError } from '../src/service/errors'
import * as L from '../src/service/limits'
import type {
	SyncDocument,
	SyncDocuments,
	SyncSnapshot,
} from '../src/service/sync-types'
import { ctx, expectError, newProject } from './helpers'
import { ok } from './mcp-client'

const web: Context = { ...ctx, source: 'web' }

// Nothing there to act on
class Skip extends Error {}

function must<T>(value: T | null | undefined): T {
	if (value === null || value === undefined) throw new Skip()
	return value
}

type Full = Extract<SyncSnapshot, { documents: unknown }>

async function snapshot(known?: string) {
	return service.syncSnapshot(ctx, { known })
}

const full = async () => (await snapshot()) as Full

const read = (ids: string[]) => service.syncDocuments(ctx, { ids })

const create = (project: string, input: object = {}, by: Context = web) =>
	service.createDocument(by, { project, title: 'Doc', ...input })

describe('snapshot', () => {
	it('lists everything in normalised form', async () => {
		const project = await newProject()
		await service.updateProject(ctx, {
			project,
			name: 'Named',
			description: 'About',
		})
		const child = await service.createProject(ctx, {
			name: `${project} child`,
			slug: `${project}-child`,
			parent: project,
			template: false,
		})
		const folder = await service.createFolder(ctx, {
			project,
			path: 'A/B',
			description: 'Inner',
		})
		const collection = await service.createCollection(ctx, {
			project,
			name: 'Rows',
			folder: 'A',
			description: 'Some',
			fields: [{ name: 'State', type: 'select', options: ['on'] }],
		})
		const doc = await create(project, { folder: 'A/B' })
		const archived = await create(project)
		await service.archiveDocument(web, { id: archived.id })

		const all = await full()
		const found = must(all.projects.find((p) => p.slug === project))
		expect(found).toMatchObject({
			name: 'Named',
			description: 'About',
			status: 'active',
			parent_id: null,
		})
		expect(all.projects.find((p) => p.slug === child.slug)?.parent_id).toBe(
			found.id,
		)
		const inner = must(all.folders.find((f) => f.id === folder.id))
		expect(inner).toMatchObject({
			project_id: found.id,
			name: 'B',
			description: 'Inner',
			position: 0,
		})
		const outer = must(all.folders.find((f) => f.id === inner.parent_id))
		expect(outer.name).toBe('A')
		expect(all.collections.find((c) => c.id === collection.id)).toMatchObject({
			project_id: found.id,
			folder_id: outer.id,
			name: 'Rows',
			description: 'Some',
			version: 1,
			fields: collection.fields,
		})
		expect(all.documents).toContainEqual([doc.id, 1, expect.any(String)])
		expect(all.documents).toContainEqual([archived.id, 2, expect.any(String)])

		const counts = await env.DB.prepare(
			`SELECT (SELECT COUNT(*) FROM projects) AS projects, (SELECT COUNT(*) FROM folders) AS folders,
				(SELECT COUNT(*) FROM collections) AS collections, (SELECT COUNT(*) FROM documents) AS documents`,
		).first<Record<string, number>>()
		expect({
			projects: all.projects.length,
			folders: all.folders.length,
			collections: all.collections.length,
			documents: all.documents.length,
		}).toEqual(counts)
	})

	it('answers unchanged for the digest the client holds', async () => {
		const { digest } = await full()
		expect((await snapshot()).digest).toBe(digest)
		expect(await snapshot(digest)).toEqual({ unchanged: true, digest })
		expect(await snapshot('stale')).toHaveProperty('documents')
	})

	it('changes its digest on every mutation', async () => {
		const project = await newProject()
		const other = await newProject()
		await service.createFolder(ctx, { project, path: 'Kept' })
		let folder = ''
		let collection = ''
		let field = ''
		let id = ''
		const version = async () => (await service.getDocument(ctx, { id })).version
		const schema = (fields: object[], extra: object = {}) =>
			service.getCollection(ctx, { project, collection }).then(({ version }) =>
				service.updateCollection(ctx, {
					project,
					collection,
					base_version: version,
					fields,
					...extra,
				}),
			)
		const mutations: [string, () => Promise<unknown>][] = [
			['createProject', () => newProject()],
			[
				'project name',
				() => service.updateProject(ctx, { project, name: 'New' }),
			],
			[
				'project description',
				() => service.updateProject(ctx, { project, description: 'New' }),
			],
			[
				'project archive',
				() =>
					service.updateProject(ctx, { project: other, status: 'archived' }),
			],
			[
				'project move',
				() => service.updateProject(ctx, { project: other, parent: project }),
			],
			[
				'createFolder',
				async () => {
					folder = (await service.createFolder(ctx, { project, path: 'F' })).id
				},
			],
			[
				'folder rename',
				() => service.updateFolder(ctx, { project, folder, name: 'G' }),
			],
			[
				'folder description',
				() =>
					service.updateFolder(ctx, { project, folder, description: 'New' }),
			],
			[
				'folder position',
				() => service.updateFolder(ctx, { project, folder, position: 7 }),
			],
			[
				'folder move',
				() => service.updateFolder(ctx, { project, folder, parent: 'Kept' }),
			],
			['deleteFolder', () => service.deleteFolder(ctx, { project, folder })],
			[
				'createCollection',
				async () => {
					const made = await service.createCollection(ctx, {
						project,
						name: 'C',
						fields: [{ name: 'One', type: 'text' }],
					})
					collection = made.id
					field = must(made.fields[0]).id
				},
			],
			[
				'collection rename',
				() => service.updateCollection(ctx, { project, collection, name: 'D' }),
			],
			[
				'collection description',
				() =>
					service.updateCollection(ctx, {
						project,
						collection,
						description: 'New',
					}),
			],
			[
				'collection move',
				() =>
					service.updateCollection(ctx, {
						project,
						collection,
						folder: 'Kept',
					}),
			],
			[
				'field rename',
				() => schema([{ id: field, name: 'Two', type: 'text' }]),
			],
			[
				'field add',
				() =>
					schema([
						{ id: field, name: 'Two', type: 'text' },
						{ name: 'Three', type: 'number' },
					]),
			],
			['field remove', () => schema([], { force: true })],
			[
				'createDocument',
				async () => {
					id = (await create(project)).id
				},
			],
			[
				'createWebDocument',
				() => service.createWebDocument(web, { project, title: 'Web' }),
			],
			[
				'updateDocument',
				async () =>
					service.updateDocument(ctx, {
						id,
						base_version: await version(),
						body: 'b',
					}),
			],
			[
				'saveDocument',
				async () =>
					service.saveDocument(web, {
						id,
						base_version: await version(),
						body: 'c',
						autosave: true,
					}),
			],
			['moveDocument', () => service.moveDocument(ctx, { id, folder: 'Kept' })],
			[
				'move to collection',
				() => service.moveDocument(ctx, { id, collection }),
			],
			['move out', () => service.moveDocument(ctx, { id, folder: '' })],
			['archive', () => service.archiveDocument(ctx, { id })],
			['restore', () => service.restoreDocument(ctx, { id })],
			[
				'restoreRevision',
				async () =>
					service.restoreRevision(web, {
						id,
						version: 1,
						base_version: await version(),
					}),
			],
			[
				'deleteCollection',
				() => service.deleteCollection(ctx, { project, collection }),
			],
		]
		let { digest } = await full()
		for (const [name, mutate] of mutations) {
			await mutate()
			const next = (await full()).digest
			expect(next, name).not.toBe(digest)
			expect((await full()).digest, name).toBe(next)
			digest = next
		}
	})
})

describe('documents', () => {
	it('returns stored rows in request order, without unknown ids', async () => {
		const project = await newProject()
		const collection = await service.createCollection(ctx, {
			project,
			name: 'C',
			fields: [{ name: 'Note', type: 'text' }],
		})
		const a = await create(project, {
			collection: 'C',
			tags: ['t'],
			properties: { Note: 'n' },
		})
		const b = await create(project, { body: 'B' }, ctx)
		await service.archiveDocument(web, { id: b.id })

		const result = await read([b.id, 'nope', a.id, b.id])
		expect(result.pending).toEqual([])
		expect(result.documents.map((d) => d.id)).toEqual([b.id, a.id])
		const [second, first] = result.documents as [SyncDocument, SyncDocument]
		expect(second).toMatchObject({
			body: 'B',
			version: 2,
			source: 'web',
			collection_id: null,
		})
		expect(second.archived_at).not.toBeNull()
		expect(first).toMatchObject({
			collection_id: collection.id,
			folder_id: null,
			properties: { [must(collection.fields[0]).id]: 'n' },
			tags: ['t'],
			source: 'web',
			created_by: 'tester',
			archived_at: null,
		})
		expect(first.write_id).toBeNull()
		expect(await read([])).toEqual({ documents: [], pending: [] })
		expect(await read(['nope'])).toEqual({ documents: [], pending: [] })
	})

	it('gives the token of a write to the user who sent it only', async () => {
		const token = 'a'.repeat(16)
		const { document } = await service.createWebDocument(web, {
			project: await newProject(),
			title: 'Doc',
			write_id: token,
		})
		const { id } = document
		const row = async (by: Context = web) =>
			must((await service.syncDocuments(by, { ids: [id] })).documents[0])
		const mine = await row()
		expect(mine.write_id).toBe(token)
		expect(mine.stamp).toMatch(/^[0-9a-z]{8}$/)
		expect((await full()).documents).toContainEqual([id, 1, mine.stamp])
		expect((await row({ ...web, author: 'other' })).write_id).toBeNull()

		// Without a token the stored write_id is the server's own
		await service.saveDocument(web, { id, base_version: 1, body: 'b' })
		const saved = await row()
		expect(saved.write_id).toBeNull()
		expect(saved.stamp).not.toBe(mine.stamp)
	})

	it('takes more than 100 ids, up to the maximum', async () => {
		const project = await newProject()
		const ids: string[] = []
		for (let i = 0; i < 150; i++) ids.push((await create(project)).id)
		ids.reverse()
		const result = await read(ids)
		expect(result.documents.map((d) => d.id)).toEqual(ids)
		const many = Array.from({ length: L.SYNC_IDS_MAX + 1 }, (_, i) => `x${i}`)
		await expectError(read(many), 'invalid_input')
	})

	// [body, how many fit]
	it.each([
		['plain', 'a'.repeat(400 * 1024), 5],
		['escaped', '"'.repeat(400 * 1024), 2],
		['multibyte', 'é'.repeat(200 * 1024), 5],
		['larger than the limit once escaped', '\u0001'.repeat(400 * 1024), 1],
	])('bounds a response in bytes: %s', async (_, body, fits) => {
		const project = await newProject()
		const ids: string[] = []
		for (let i = 0; i < 7; i++) {
			ids.push((await create(project, { body })).id)
		}
		// Small, but after the cut: waits its turn
		const small = (await create(project)).id
		const asked = [...ids, 'nope', small]

		const result = await read(asked)
		expect(result.documents.map((d) => d.id)).toEqual(ids.slice(0, fits))
		expect(result.pending).toEqual([...ids.slice(fits), small])
		if (fits > 1) {
			const size = new TextEncoder().encode(
				JSON.stringify(result.documents),
			).length
			expect(size).toBeLessThanOrEqual(L.SYNC_BATCH_BYTES + 100)
		}
		let pending = result.pending
		const got = result.documents.map((d) => d.id)
		while (pending.length) {
			const next = await read(pending)
			got.push(...next.documents.map((d) => d.id))
			pending = next.pending
		}
		expect(got).toEqual([...ids, small])
	})
})

describe('over HTTP', () => {
	const call = async (path: string, body?: unknown) => {
		const res = await exports.default.fetch(`http://localhost/api${path}`, {
			method: body ? 'POST' : 'GET',
			headers: {
				Host: 'localhost',
				Origin: 'http://localhost',
				'Content-Type': 'application/json',
			},
			body: body ? JSON.stringify(body) : undefined,
		})
		return res.json()
	}

	it('serves both reads', async () => {
		const { id } = await create(await newProject())
		const all = (await call('/sync')) as Full
		expect(all.documents).toContainEqual([id, 1, expect.any(String)])
		expect(await call(`/sync?known=${all.digest}`)).toEqual({
			unchanged: true,
			digest: all.digest,
		})
		const result = (await call('/sync/documents', {
			ids: [id],
		})) as SyncDocuments
		expect(result.documents[0]?.id).toBe(id)
		expect(await call('/sync/documents', {})).toMatchObject({
			error: 'invalid_input',
		})
	})
})

type Copy = {
	digest?: string
	lists: Pick<Full, 'projects' | 'folders' | 'collections'>
	documents: Map<string, SyncDocument>
}

async function sync(copy: Copy) {
	const next = await snapshot(copy.digest)
	if (next.unchanged) return
	const { digest, documents, ...lists } = next
	copy.digest = digest
	copy.lists = lists
	const listed = new Set(documents.map(([id]) => id))
	for (const id of copy.documents.keys()) {
		if (!listed.has(id)) copy.documents.delete(id)
	}
	let wanted = documents
		.filter(([id, version, stamp]) => {
			const held = copy.documents.get(id)
			return held?.version !== version || held.stamp !== stamp
		})
		.map(([id]) => id)
	while (wanted.length) {
		const batch = wanted.slice(0, L.SYNC_IDS_MAX)
		const result = await read(batch)
		for (const document of result.documents) {
			copy.documents.set(document.id, document)
		}
		wanted = [...result.pending, ...wanted.slice(L.SYNC_IDS_MAX)]
	}
}

const rows = async (sql: string) =>
	(await env.DB.prepare(sql).all<Record<string, unknown>>()).results

async function expectEqual(copy: Copy, step: number) {
	const without = (list: Record<string, unknown>[], ...keys: string[]) =>
		list.map((row) =>
			Object.fromEntries(
				Object.entries(row).filter(([key]) => !keys.includes(key)),
			),
		)
	const byId = (list: { id: unknown }[]) =>
		[...list].sort((a, b) => String(a.id).localeCompare(String(b.id)))
	const projects = await rows('SELECT * FROM projects')
	const folders = await rows('SELECT * FROM folders')
	const collections = await rows('SELECT * FROM collections')
	const documents = await rows(
		`SELECT d.*, r.source FROM documents d
		JOIN revisions r ON r.document_id = d.id AND r.version = d.version`,
	)
	const at = `after mutation ${step}`
	expect(byId(copy.lists.projects), at).toEqual(byId(projects as never))
	expect(byId(copy.lists.folders), at).toEqual(
		byId(without(folders, 'name_key') as never),
	)
	expect(byId(copy.lists.collections), at).toEqual(
		byId(
			without(collections, 'name_key').map((row) => ({
				...row,
				fields: JSON.parse(row.fields as string),
			})) as never,
		),
	)
	expect(byId([...copy.documents.values()]), at).toEqual(
		byId(
			without(documents, 'seq').map((row) => ({
				...row,
				stamp: (row.write_id as string).slice(-8),
				write_id:
					row.updated_by === ctx.author &&
					(row.write_id as string).includes('.')
						? (row.write_id as string).slice(0, 16)
						: null,
				properties: JSON.parse(row.properties as string),
				tags: JSON.parse(row.tags as string),
			})) as never,
		),
	)
}

describe('a local copy', () => {
	it('converges after a restore reuses version numbers', async () => {
		const { id } = await create(await newProject(), { body: 'first' })
		const old = must(
			await env.DB.prepare('SELECT * FROM documents WHERE id = ?')
				.bind(id)
				.first<Record<string, unknown>>(),
		)
		const save = (body: string) =>
			service.saveDocument(web, { id, base_version: 1, body })
		await save('lost')

		const copy: Copy = {
			lists: { projects: [], folders: [], collections: [] },
			documents: new Map(),
		}
		await sync(copy)
		const before = copy.digest

		// As a backup from before that save would have it
		await env.DB.batch([
			env.DB.prepare(
				'UPDATE documents SET body = ?, version = 1, write_id = ?, updated_at = ? WHERE id = ?',
			).bind(old.body, old.write_id, old.updated_at, id),
			env.DB.prepare(
				'DELETE FROM revisions WHERE document_id = ? AND version > 1',
			).bind(id),
		])
		await save('written since')
		expect(copy.documents.get(id)).toMatchObject({ version: 2, body: 'lost' })

		await sync(copy)
		expect(copy.digest).not.toBe(before)
		expect(copy.documents.get(id)).toMatchObject({
			version: 2,
			body: 'written since',
		})
		await expectEqual(copy, 0)
	})

	it('stays equal to the database through random mutations', async () => {
		// Seeded, so a failure repeats
		let seed = 42
		const random = (n: number) => {
			seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
			return Math.floor((seed / 2 ** 32) * n)
		}
		const pick = <T>(list: T[]): T | undefined => list[random(list.length)]

		const slugs = [await newProject(true), await newProject()]
		const projects = () =>
			rows(
				"SELECT id, slug FROM projects WHERE slug <> 'shared' ORDER BY rowid",
			) as Promise<{ id: string; slug: string }[]>
		const inProject = async <T>(table: string) => {
			const project = must(pick(await projects()))
			const found = (await rows(
				`SELECT * FROM ${table} WHERE project_id = '${project.id}' ORDER BY rowid`,
			)) as T[]
			return { project: project.slug, row: pick(found) }
		}
		type Doc = { id: string; version: number }
		const document = async () =>
			pick(
				(await rows('SELECT id, version FROM documents ORDER BY seq')) as Doc[],
			)
		const by = () => (random(2) ? web : ctx)
		const text = () => `t${random(1e6)}`

		const mutations: (() => Promise<unknown>)[] = [
			async () => {
				if (slugs.length < 6) slugs.push(await newProject(!random(3)))
			},
			() =>
				service.updateProject(ctx, {
					project: must(pick(slugs)),
					...pick<object>([
						{ name: text() },
						{ description: text() },
						{ status: pick(['active', 'archived']) },
						{ parent: pick([...slugs, '']) },
					]),
				}),
			async () => {
				const { project, row } = await inProject<{ id: string }>('folders')
				await service.createFolder(ctx, {
					project,
					path: text(),
					parent: random(2) ? row?.id : undefined,
				})
			},
			async () => {
				const { project, row } = await inProject<{ id: string }>('folders')
				const target = await service.projectTree(ctx, { project })
				await service.updateFolder(ctx, {
					project,
					folder: must(row).id,
					...pick<object>([
						{ name: text() },
						{ description: text() },
						{ position: random(10) },
						{ parent: pick(target.folders)?.id ?? '' },
					]),
				})
			},
			async () => {
				const { project, row } = await inProject<{ id: string }>('folders')
				await service.deleteFolder(ctx, { project, folder: must(row).id })
			},
			async () => {
				const { project } = await inProject('folders')
				await service.createCollection(ctx, {
					project,
					name: text(),
					fields: [
						{ name: 'Note', type: 'text' },
						{ name: 'State', type: 'select', options: ['a', 'b'] },
					],
				})
			},
			async () => {
				const { project, row } = await inProject<{
					id: string
					version: number
					fields: string
				}>('collections')
				const fields = JSON.parse(must(row).fields) as { id: string }[]
				await service.updateCollection(ctx, {
					project,
					collection: must(row).id,
					...pick<object>([
						{ name: text() },
						{ description: text() },
						{ folder: '' },
						{
							base_version: must(row).version,
							force: true,
							fields: fields.map((f, i) =>
								i ? f : { ...f, name: text(), type: 'text' },
							),
						},
						{
							base_version: must(row).version,
							force: true,
							fields: fields.slice(1),
						},
					]),
				})
			},
			async () => {
				const { project, row } = await inProject<{ id: string }>('collections')
				await service.deleteCollection(ctx, {
					project,
					collection: must(row).id,
				})
			},
		]
		const documentMutations: (() => Promise<unknown>)[] = [
			async () => {
				const { project, row } = await inProject<{ id: string }>('folders')
				await create(project, { folder: row?.id, body: text() }, by())
			},
			async () => {
				const { project, row } = await inProject<{
					id: string
					fields: string
				}>('collections')
				await create(project, { collection: must(row).id, title: text() }, by())
			},
			async () => {
				const doc = must(await document())
				const source = by()
				await (source === web ? service.saveDocument : service.updateDocument)(
					source,
					{
						id: doc.id,
						base_version: doc.version,
						body: text(),
						tags: [text()],
						...(source === web && random(2) && { write_id: newId(16) }),
						...(source === web && { autosave: true }),
					},
				)
			},
			async () => {
				// Only rows of a collection have properties
				const doc = must(
					pick(
						(await rows(
							'SELECT id, version FROM documents WHERE collection_id IS NOT NULL ORDER BY seq',
						)) as Doc[],
					),
				)
				const current = await service.getDocument(ctx, { id: doc.id })
				const field = current.collection?.fields.find((f) => f.type === 'text')
				await service.updateDocument(by(), {
					id: doc.id,
					base_version: doc.version,
					properties: { [must(field).name]: text() },
				})
			},
			async () => {
				const { project, row } = await inProject<{ id: string }>(
					random(2) ? 'folders' : 'collections',
				)
				const collection = row && 'fields' in row
				await service.moveDocument(by(), {
					id: must(await document()).id,
					project,
					...(collection ? { collection: row.id } : { folder: row?.id ?? '' }),
				})
			},
			async () =>
				service.archiveDocument(by(), { id: must(await document()).id }),
			async () =>
				service.restoreDocument(by(), { id: must(await document()).id }),
			async () => {
				const doc = must(await document())
				const { revisions } = await service.listRevisions(ctx, { id: doc.id })
				await service.restoreRevision(by(), {
					id: doc.id,
					version: must(pick(revisions)).version,
					base_version: doc.version,
				})
			},
			async () => {
				const made = await ok('create_document', {
					project: pick(slugs),
					title: text(),
					body: text(),
				})
				await ok('update_document', {
					id: made.id,
					base_version: 1,
					title: text(),
				})
			},
		]
		const all = [...mutations, ...documentMutations, ...documentMutations]

		const copy: Copy = {
			lists: { projects: [], folders: [], collections: [] },
			documents: new Map(),
		}
		await sync(copy)
		let done = 0
		let refused = 0
		const succeeded = new Set<number>()
		while (done < 350) {
			const index = random(all.length)
			try {
				await must(all[index])()
			} catch (error) {
				// Random picks often break a rule, or find nothing to act on
				if (!(error instanceof Skip || error instanceof ServiceError)) {
					throw error
				}
				refused++
				expect(refused).toBeLessThan(2000)
				continue
			}
			done++
			const kinds = mutations.length + documentMutations.length
			succeeded.add(index < kinds ? index : index - documentMutations.length)
			// Sometimes several mutations pass between syncs
			if (random(3)) continue
			await sync(copy)
			await expectEqual(copy, done)
		}
		await sync(copy)
		await expectEqual(copy, done)
		expect(succeeded.size).toBe(mutations.length + documentMutations.length)
	}, 120_000)
})
