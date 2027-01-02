import { env, exports } from 'cloudflare:workers'
import { afterEach, describe, expect, it } from 'vitest'
import * as service from '../src/service'
import { MAX_LOGO_BYTES } from '../src/service/limits'
import {
	DEFAULT_TEMPLATE,
	TEMPLATE_COLLECTIONS,
	TEMPLATE_FOLDERS,
} from '../src/service/template'
import { ctx, expectError, newProject } from './helpers'

afterEach(async () => {
	await env.DB.prepare('DELETE FROM settings').run()
})

const names = DEFAULT_TEMPLATE.collections
const folders = [
	{ name: 'Product', description: 'What we build' },
	{ name: 'Code', description: '' },
]

async function made(project: string) {
	const overview = await service.projectOverview(ctx, { project })
	const area = async (collection: string) =>
		(await service.getCollection(ctx, { project, collection })).fields.find(
			(f) => f.name === 'Area',
		)?.options
	return {
		folders: overview.folders.map(({ name, description }) => ({
			name,
			description,
		})),
		collections: overview.collections.map((c) => c.name).sort(),
		area,
	}
}

const defaultArea = (name: string) =>
	TEMPLATE_COLLECTIONS.find((c) => c.name === name)?.fields.find(
		(f) => f.name === 'Area',
	)?.options

describe('template settings', () => {
	it('uses the defaults without a saved row', async () => {
		expect(await service.getTemplate(ctx)).toEqual(DEFAULT_TEMPLATE)
		const project = await made(await newProject(true))
		expect(project.folders).toEqual(TEMPLATE_FOLDERS)
		expect(project.collections).toEqual(names)
		for (const name of names) {
			expect(await project.area(name)).toEqual(defaultArea(name))
		}
	})

	it('creates the saved folders in order, and leaves existing projects', async () => {
		const before = await newProject(true)
		await service.updateTemplate(ctx, {
			folders,
			collections: ['Decisions', 'Decisions', 'Resources'],
		})
		expect(await service.getTemplate(ctx)).toEqual({
			folders,
			collections: names,
		})
		const project = await made(await newProject(true))
		expect(project.folders).toEqual(folders)
		expect(project.collections).toEqual(names)
		for (const name of names) {
			expect(await project.area(name)).toEqual(['Product', 'Code'])
		}
		expect((await made(before)).folders).toEqual(TEMPLATE_FOLDERS)
	})

	it('keeps the default Area when only descriptions and order change', async () => {
		await service.updateTemplate(ctx, {
			folders: TEMPLATE_FOLDERS.map((f) => ({ name: f.name })).reverse(),
			collections: names,
		})
		const project = await made(await newProject(true))
		for (const name of names) {
			expect(await project.area(name)).toEqual(defaultArea(name))
		}
	})

	it('leaves Area out without folders', async () => {
		await service.updateTemplate(ctx, { folders: [], collections: names })
		const project = await made(await newProject(true))
		expect(project.folders).toEqual([])
		expect(project.collections).toEqual(names)
		for (const name of names) {
			expect(await project.area(name)).toBeUndefined()
		}
	})

	it('can add nothing', async () => {
		await service.updateTemplate(ctx, { folders: [], collections: [] })
		const project = await made(await newProject(true))
		expect(project.folders).toEqual([])
		expect(project.collections).toEqual([])
	})

	it('adds nothing with template false', async () => {
		await service.updateTemplate(ctx, { folders, collections: names })
		const project = await made(await newProject())
		expect(project.folders).toEqual([])
		expect(project.collections).toEqual([])
	})

	it('refuses duplicate names, a slash and an unknown collection', async () => {
		const refused = (input: object) =>
			expectError(
				service.updateTemplate(ctx, { folders, collections: [], ...input }),
				'invalid_input',
			)
		await refused({ folders: [{ name: 'Code' }, { name: ' code ' }] })
		await refused({ folders: [{ name: 'A/B' }] })
		await refused({ collections: ['Vendors'] })
		expect(await service.getTemplate(ctx)).toEqual(DEFAULT_TEMPLATE)
	})

	it('is read and saved over HTTP', async () => {
		const request = async (method = 'GET', body?: unknown) => {
			const res = await exports.default.fetch(
				'http://localhost/api/settings/template',
				{
					method,
					headers: {
						Host: 'localhost',
						Origin: 'http://localhost',
						'Content-Type': 'application/json',
					},
					body: body === undefined ? undefined : JSON.stringify(body),
				},
			)
			return { status: res.status, data: await res.json() }
		}
		expect(await request()).toEqual({ status: 200, data: DEFAULT_TEMPLATE })
		const saved = { folders, collections: ['Resources'] }
		expect(await request('PUT', saved)).toEqual({ status: 200, data: saved })
		expect(await request()).toEqual({ status: 200, data: saved })
		expect((await request('PUT', { folders })).status).toBe(400)
	})
})

describe('logo setting', () => {
	const uri = (type: string, bytes: number) =>
		`data:image/${type};base64,${btoa('a'.repeat(bytes))}`
	const light = uri('png', 10)
	const dark = uri('svg+xml', 11)
	const synced = async () => {
		const snapshot = await service.syncSnapshot(ctx, {})
		if (snapshot.unchanged) throw new Error('No content')
		return snapshot
	}

	it('is saved, replaced and removed, and part of the snapshot', async () => {
		const none = await synced()
		expect(none.logo).toBeNull()

		expect(await service.updateLogo(ctx, { light, dark })).toEqual({
			logo: { light, dark },
		})
		const both = await synced()
		expect(both.logo).toEqual({ light, dark })
		expect(both.digest).not.toBe(none.digest)

		const next = { light: uri('webp', MAX_LOGO_BYTES), dark: null }
		await service.updateLogo(ctx, next)
		const replaced = await synced()
		expect(replaced.logo).toEqual(next)
		expect(replaced.digest).not.toBe(both.digest)

		expect(await service.updateLogo(ctx, { light: null, dark: null })).toEqual({
			logo: null,
		})
		expect(await synced()).toEqual(none)
	})

	it('refuses what is not a small enough image', async () => {
		const refused = async (input: object) =>
			expectError(
				service.updateLogo(ctx, { light, dark: null, ...input }),
				'invalid_input',
			)
		await refused({ light: null, dark })
		for (const value of [
			uri('gif', 10),
			'data:text/html;base64,PGI+',
			'https://example.com/logo.png',
			`${light}"><script>`,
			`${light}\n`,
			'data:image/png;base64,not base64',
			'data:image/png;base64,abc',
			'data:image/png;base64,',
			uri('png', MAX_LOGO_BYTES + 1),
		]) {
			await refused({ light: value })
			await refused({ dark: value })
		}
		expect((await synced()).logo).toBeNull()
	})

	it('is saved over HTTP', async () => {
		const put = async (body: unknown) => {
			const res = await exports.default.fetch(
				'http://localhost/api/settings/logo',
				{
					method: 'PUT',
					headers: {
						Host: 'localhost',
						Origin: 'http://localhost',
						'Content-Type': 'application/json',
					},
					body: JSON.stringify(body),
				},
			)
			return { status: res.status, data: await res.json() }
		}
		expect(await put({ light, dark })).toEqual({
			status: 200,
			data: { logo: { light, dark } },
		})
		expect((await put({ light })).status).toBe(400)
		expect((await synced()).logo).toEqual({ light, dark })
	})
})
