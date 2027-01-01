import { env } from 'cloudflare:workers'
import { expect } from 'vitest'
import * as service from '../src/service'
import { newId, type Context } from '../src/service/context'
import type { ErrorCode } from '../src/service/errors'

export const ctx: Context = {
	db: env.DB,
	author: 'tester',
	source: 'mcp',
}

export async function newProject(template = false): Promise<string> {
	const slug = `p-${newId(8)}`
	await service.createProject(ctx, { name: slug, slug, template })
	return slug
}

export async function expectError(promise: Promise<unknown>, code: ErrorCode) {
	await expect(promise).rejects.toMatchObject({ code })
}

export async function count(sql: string, ...binds: unknown[]): Promise<number> {
	const row = await env.DB.prepare(sql)
		.bind(...binds)
		.first<{ n: number }>()
	return row?.n ?? 0
}
