import { now, type Context } from './context'
import * as s from './schemas'
import type { Logo } from './sync-types'
import { DEFAULT_TEMPLATE, type Template } from './template'

export async function getTemplate(ctx: Context): Promise<Template> {
	const row = await ctx.db
		.prepare("SELECT value FROM settings WHERE key = 'template'")
		.first<{ value: string }>()
	return row ? (JSON.parse(row.value) as Template) : DEFAULT_TEMPLATE
}

export async function updateTemplate(
	ctx: Context,
	input: unknown,
): Promise<Template> {
	const template = s.parse(s.updateTemplate, input)
	await put(ctx, 'template', template)
	return template
}

export async function updateLogo(
	ctx: Context,
	input: unknown,
): Promise<{ logo: Logo | null }> {
	const { light, dark } = s.parse(s.updateLogo, input)
	if (light === null) {
		await ctx.db.prepare("DELETE FROM settings WHERE key = 'logo'").run()
		return { logo: null }
	}
	const logo = { light, dark }
	await put(ctx, 'logo', logo)
	return { logo }
}

async function put(ctx: Context, key: string, value: unknown) {
	await ctx.db
		.prepare(
			`INSERT INTO settings (key, value, updated_at) VALUES (?1, ?2, ?3)
			ON CONFLICT (key) DO UPDATE SET value = ?2, updated_at = ?3`,
		)
		.bind(key, JSON.stringify(value), now())
		.run()
}
