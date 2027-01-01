import { env } from 'cloudflare:workers'
import { expect, it } from 'vitest'
import { compareNocase, compareText, nameKey } from '../src/service/shared'

const NAMES = [
	'',
	'a',
	'A',
	'ab',
	'Ab',
	'b',
	'B',
	'_',
	'1',
	'10',
	'2',
	'é',
	'É',
	'e\u0301',
	'z',
	'\ue000',
	'\uffff',
	'😀',
	'😁',
	'a😀',
	'a\uffff',
]

const inSqlite = async (order: string) =>
	(
		await env.DB.prepare(
			`SELECT value FROM json_each(?) ORDER BY value ${order}, key`,
		)
			.bind(JSON.stringify(NAMES))
			.all<{ value: string }>()
	).results.map((row) => row.value)

it('orders names as SQLite does', async () => {
	expect([...NAMES].sort(compareText)).toEqual(await inSqlite(''))
	expect([...NAMES].sort(compareNocase)).toEqual(
		await inSqlite('COLLATE NOCASE'),
	)
	expect(nameKey('E\u0301')).toBe('é')
})
