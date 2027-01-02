import { now, type Context } from './context'
import * as s from './schemas'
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
	await ctx.db
		.prepare(
			`INSERT INTO settings (key, value, updated_at) VALUES ('template', ?1, ?2)
			ON CONFLICT (key) DO UPDATE SET value = ?1, updated_at = ?2`,
		)
		.bind(JSON.stringify(template), now())
		.run()
	return template
}
