import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	renameSync,
	rmSync,
	writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { promisify } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'

export const root = resolve(import.meta.dirname, '../..')

// In foreign-key order, with the key that identifies a row
const TABLES = {
	projects: ['id'],
	folders: ['id'],
	collections: ['id'],
	documents: ['id'],
	revisions: ['document_id', 'version'],
	settings: ['key'],
}
const SEARCH = 'documents_fts'
const SEARCH_COLUMNS = ['title', 'body', 'tags', 'props']
const OTHER_TABLES = [
	'd1_migrations',
	...['data', 'idx', 'content', 'docsize', 'config'].map(
		(part) => `${SEARCH}_${part}`,
	),
]
export const ALL_TABLES = [...Object.keys(TABLES), SEARCH, ...OTHER_TABLES]

// A cut off export lacks it
const DUMP_END = /PRAGMA writable_schema=OFF;\s*COMMIT;\s*$/

export function load(sql) {
	if (!DUMP_END.test(sql.slice(-200))) {
		throw new Error('The dump is incomplete')
	}
	const db = new DatabaseSync(':memory:')
	// The dump writes the search table's schema directly
	db.enableDefensive(false)
	db.exec(sql)
	db.exec('PRAGMA writable_schema=RESET')
	return db
}

export const readBackup = (file) =>
	load(gunzipSync(readFileSync(file)).toString('utf8'))

const all = (db, sql) => db.prepare(sql).all()
const count = (db, sql) => db.prepare(`SELECT count(*) AS n ${sql}`).get().n

export function verify(db) {
	const tables = all(db, "SELECT name FROM sqlite_schema WHERE type = 'table'")
		.map((row) => row.name)
		.filter((name) => !name.startsWith('sqlite_') && !name.startsWith('_cf_'))
	const unknown = tables.filter((name) => !ALL_TABLES.includes(name))
	if (unknown.length) {
		throw new Error(
			`Unknown tables, add them to scripts/lib/backup.mjs: ${unknown.join(', ')}`,
		)
	}
	const missing = ALL_TABLES.filter((name) => !tables.includes(name))
	if (missing.length) throw new Error(`Missing tables: ${missing.join(', ')}`)

	const integrity = all(db, 'PRAGMA integrity_check')
	if (integrity[0]?.integrity_check !== 'ok') {
		throw new Error(`Integrity check failed: ${JSON.stringify(integrity[0])}`)
	}
	const orphans = all(db, 'PRAGMA foreign_key_check')
	if (orphans.length) {
		throw new Error(`${orphans.length} foreign key violations`)
	}
	const unrevised = count(
		db,
		`FROM documents d WHERE NOT EXISTS (
			SELECT 1 FROM revisions r WHERE r.document_id = d.id AND r.version = d.version)`,
	)
	if (unrevised) {
		throw new Error(
			`${unrevised} documents lack a revision of their current version`,
		)
	}
	const unindexed = count(
		db,
		`FROM documents WHERE seq NOT IN (SELECT rowid FROM ${SEARCH})`,
	)
	const stray = count(
		db,
		`FROM ${SEARCH} WHERE rowid NOT IN (SELECT seq FROM documents)`,
	)
	if (unindexed || stray) {
		throw new Error(
			`Search rows don't match documents: ${unindexed} missing, ${stray} stray`,
		)
	}
	return Object.fromEntries(
		[...Object.keys(TABLES), SEARCH, 'd1_migrations'].map((table) => [
			table,
			count(db, `FROM ${table}`),
		]),
	)
}

export const formatCounts = (counts) =>
	Object.entries(counts)
		.map(([table, n]) => `  ${table}: ${n}`)
		.join('\n')

export const defaultDir = () =>
	join(
		process.env.XDG_DATA_HOME || join(homedir(), '.local/share'),
		'knowledge-base/backups',
	)

function restrict(path, mode) {
	try {
		chmodSync(path, mode)
	} catch {
		// Some file systems refuse modes
	}
}

export function prepareDir(dir) {
	const target = resolve(dir ?? defaultDir())
	let existing = target
	while (!existsSync(existing)) existing = dirname(existing)
	const real = resolve(realpathSync(existing), relative(existing, target))
	const inside = relative(realpathSync(root), real)
	if (inside !== '..' && !inside.startsWith(`..${sep}`)) {
		throw new Error(`Backups don't belong in the repository: ${target}`)
	}
	// A missing parent can mean a drive that isn't mounted
	if (dir !== undefined && !existsSync(dirname(target))) {
		throw new Error(`${dirname(target)} doesn't exist. Is the drive mounted?`)
	}
	const created = mkdirSync(target, { recursive: true, mode: 0o700 })
	// A directory the user picked and already had keeps its mode
	if (created || dir === undefined) restrict(target, 0o700)
	return target
}

export async function withTempDir(run) {
	const base = join(
		process.env.XDG_CACHE_HOME || join(homedir(), '.cache'),
		'knowledge-base',
	)
	mkdirSync(base, { recursive: true, mode: 0o700 })
	const dir = mkdtempSync(join(base, 'tmp-'))
	const remove = () => rmSync(dir, { recursive: true, force: true })
	const stop = () => {
		remove()
		process.exit(1)
	}
	const signals = ['SIGINT', 'SIGTERM', 'SIGHUP']
	for (const signal of signals) process.once(signal, stop)
	try {
		return await run(dir)
	} finally {
		remove()
		for (const signal of signals) process.off(signal, stop)
	}
}

const sha256 = (data) => createHash('sha256').update(data).digest('hex')

// The destination may be watched by a sync client: only a complete file gets
// the final name
function publish(data, dir, name) {
	const partial = join(dir, '.' + name + '.partial')
	try {
		writeFileSync(partial, data, { mode: 0o600, flush: true })
		if (sha256(readFileSync(partial)) !== sha256(data)) {
			throw new Error(name + ' reads back differently')
		}
		renameSync(partial, join(dir, name))
	} finally {
		rmSync(partial, { force: true })
	}
	return join(dir, name)
}

// D1's export silently ends a text at a NUL character
async function refuseNul(db, query) {
	const tables = [
		...Object.keys(TABLES).map((table) => [table, columnsOf(db, table)]),
		[SEARCH, SEARCH_COLUMNS],
	]
	for (const [table, columns] of tables) {
		const cut = columns.map((column) => 'instr("' + column + '", char(0))')
		const rows = await query(
			'SELECT rowid AS id FROM ' + table + ' WHERE ' + cut.join(' OR '),
		)
		if (rows.length) {
			throw new Error(
				'Text with a NUL character would be cut off, remove it first: ' +
					table +
					' rowid ' +
					rows.map((row) => row.id).join(', '),
			)
		}
	}
}

export async function createBackup({
	dir,
	env,
	exportTo,
	query,
	at = new Date(),
}) {
	return withTempDir(async (work) => {
		const raw = join(work, 'export.sql')
		await exportTo(raw)
		const sql = readFileSync(raw)
		const db = load(sql.toString('utf8'))
		const counts = verify(db)
		await refuseNul(db, query)
		db.close()
		const stamp = at.toISOString().replace(/[-:.]/g, '')
		const name = `${env}-${stamp}.sql.gz`
		return { file: publish(gzipSync(sql), dir, name), counts }
	})
}

export function prune(dir, env, keep) {
	const pattern = new RegExp(`^${env}-\\d{8}T\\d{9}Z\\.sql\\.gz$`)
	const old = readdirSync(dir)
		.filter((name) => pattern.test(name))
		.sort()
		.slice(0, -Math.max(keep, 1))
	for (const name of old) rmSync(join(dir, name))
	return old
}

export const checkEnvName = (env) => {
	if (!/^[\w-]+$/.test(env)) throw new Error(`Invalid name: ${env}`)
}

const redact = (text) => text.replace(/https?:\/\/[^\s"']+/g, '<url>')

export async function wrangler(args) {
	let failure
	try {
		const { stdout } = await promisify(execFile)(
			process.execPath,
			[join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args],
			{
				cwd: root,
				maxBuffer: 256 * 1024 * 1024,
				env: {
					...process.env,
					// Its log files would keep the download URL and query results
					WRANGLER_WRITE_LOGS: 'false',
					WRANGLER_SEND_METRICS: 'false',
				},
			},
		)
		return stdout
	} catch (error) {
		const output = [error.stdout, error.stderr].filter(Boolean).join('\n')
		failure = redact(output || error.message)
	}
	// Outside the catch: a cause would carry the unredacted output
	throw new Error(`wrangler failed:\n${failure}`)
}

// D1 ends a statement at 100,000 bytes. Text travels as hex, which keeps every
// byte and hides quotes, semicolons and keywords from statement splitters.
export const MAX_STATEMENT = 100_000
const INLINE_BYTES = 2_000
const CHUNK_BYTES = 40_000

const columnsOf = (db, table) =>
	all(db, `PRAGMA table_info(${table})`).map((column) => column.name)

const text = (hex) => `CAST(X'${hex}' AS TEXT)`

function chunks(hex) {
	const out = []
	for (let start = 0; start < hex.length;) {
		let end = Math.min(start + CHUNK_BYTES * 2, hex.length)
		// Not inside a UTF-8 character: its later bytes are 0x80 to 0xBF
		while (end < hex.length && '89AB'.includes(hex[end])) end -= 2
		out.push(hex.slice(start, end))
		start = end
	}
	return out
}

function literal({ type, value }) {
	if (type === 'null') return 'NULL'
	if (type === 'integer') return String(value)
	if (type === 'text') return text(value)
	throw new Error(`Unexpected ${type} value`)
}

function rowsOf(db, table, columns) {
	const select = columns
		.map(
			(column, i) =>
				`typeof("${column}") AS t${i}, CASE typeof("${column}") WHEN 'text' THEN hex("${column}") ELSE "${column}" END AS v${i}`,
		)
		.join(', ')
	return all(db, `SELECT ${select} FROM ${table} ORDER BY rowid`).map((row) =>
		Object.fromEntries(
			columns.map((column, i) => [
				column,
				{ type: row[`t${i}`], value: row[`v${i}`] },
			]),
		),
	)
}

function parentsFirst(rows) {
	const byId = new Map(rows.map((row) => [row.id.value, row]))
	const out = new Set()
	const add = (row) => {
		if (out.has(row)) return
		const parent = byId.get(row.parent_id?.value)
		if (parent) add(parent)
		out.add(row)
	}
	rows.forEach(add)
	return [...out]
}

function insert(table, key, row, { update = false } = {}) {
	const long = []
	const values = Object.entries(row).map(([column, cell]) => {
		if (cell.type !== 'text' || cell.value.length <= INLINE_BYTES * 2) {
			return [column, literal(cell)]
		}
		long.push([column, cell.value])
		return [column, "''"]
	})
	const where = key
		.map((column) => `"${column}" = ${literal(row[column])}`)
		.join(' AND ')
	const main = update
		? `UPDATE ${table} SET ${values
				.filter(([column]) => !key.includes(column))
				.map(([column, value]) => `"${column}" = ${value}`)
				.join(', ')} WHERE ${where};`
		: `INSERT INTO ${table} (${values.map(([column]) => `"${column}"`).join(', ')}) VALUES (${values.map(([, value]) => value).join(', ')});`
	return [
		main,
		...long.flatMap(([column, hex]) =>
			chunks(hex).map(
				(chunk) =>
					`UPDATE ${table} SET "${column}" = "${column}" || ${text(chunk)} WHERE ${where};`,
			),
		),
	]
}

export function toStatements(db) {
	const statements = []
	for (const [table, key] of Object.entries(TABLES)) {
		let rows = rowsOf(db, table, columnsOf(db, table))
		if (rows[0]?.parent_id) rows = parentsFirst(rows)
		for (const row of rows) {
			// The migrations seed the shared project
			const update =
				table === 'projects' &&
				row.slug.value === Buffer.from('shared').toString('hex').toUpperCase()
			statements.push(...insert(table, key, row, { update }))
		}
	}
	// Full-text rows can't be appended to, so they are assembled in a plain table
	const staging = '_restore_search'
	statements.push(
		`CREATE TABLE ${staging} (seq INTEGER PRIMARY KEY, ${SEARCH_COLUMNS.map((c) => `"${c}" TEXT`).join(', ')});`,
	)
	for (const { rowid, ...row } of rowsOf(db, SEARCH, [
		'rowid',
		...SEARCH_COLUMNS,
	])) {
		statements.push(
			...insert(staging, ['seq'], { seq: rowid, ...row }),
			`INSERT INTO ${SEARCH} (rowid, ${SEARCH_COLUMNS.join(', ')}) SELECT seq, ${SEARCH_COLUMNS.join(', ')} FROM ${staging} WHERE seq = ${literal(rowid)};`,
		)
	}
	statements.push(`DROP TABLE ${staging};`)
	return statements
}

const migrationsOf = async (query) =>
	(await query('SELECT name FROM d1_migrations ORDER BY id')).map(
		(row) => row.name,
	)

const backupQuery = (db) => async (sql) => all(db, sql)

// `query` runs one statement on the target and returns its rows
export async function checkTarget(db, query) {
	const expected = await migrationsOf(backupQuery(db))
	const applied = await migrationsOf(query).catch((error) => {
		if (!String(error.message).includes('no such table')) throw error
		return []
	})
	const missing = expected.filter((name) => !applied.includes(name))
	const extra = applied.filter((name) => !expected.includes(name))
	if (missing.length || extra.length) {
		throw new Error(
			[
				'The migrations in the target differ from the backup.',
				missing.length && `Not applied in the target: ${missing.join(', ')}`,
				extra.length && `Not in the backup: ${extra.join(', ')}`,
				"Restore with the code of the backup's schema, then migrate.",
			]
				.filter(Boolean)
				.join('\n'),
		)
	}
	const [used] = await query(
		`SELECT (SELECT count(*) FROM projects WHERE slug <> 'shared' OR updated_at <> created_at) AS projects,
		${[...Object.keys(TABLES), SEARCH]
			.filter((table) => table !== 'projects')
			.map((table) => `(SELECT count(*) FROM ${table}) AS ${table}`)
			.join(', ')}`,
	)
	const found = Object.entries(used).filter(([, n]) => n)
	if (found.length) {
		throw new Error(
			`The target is not empty (${found.map(([table, n]) => `${n} ${table}`).join(', ')}). Restore into a new database.`,
		)
	}
}

const PAGE_CHARS = 4_000_000

export async function compare(db, query) {
	const differences = []
	const source = backupQuery(db)
	for (const [table, key] of Object.entries({
		...TABLES,
		[SEARCH]: ['rowid'],
	})) {
		const columns =
			table === SEARCH ? ['rowid', ...SEARCH_COLUMNS] : columnsOf(db, table)
		const select = `SELECT ${columns.map((c) => `CASE WHEN "${c}" IS NOT NULL THEN hex("${c}") END AS "${c}"`).join(', ')} FROM ${table} ORDER BY ${key.map((c) => `${table}."${c}"`).join(', ')}`
		const rows = await source(select)
		const [{ n }] = await query(`SELECT count(*) AS n FROM ${table}`)
		if (n !== rows.length) {
			differences.push(`${table}: ${n} rows instead of ${rows.length}`)
			continue
		}
		for (let start = 0; start < rows.length;) {
			let end = start
			for (let size = 0; end < rows.length && size < PAGE_CHARS; end++) {
				size += JSON.stringify(rows[end]).length
			}
			const page = await query(`${select} LIMIT ${end - start} OFFSET ${start}`)
			const differing = rows
				.slice(start, end)
				.filter((row, i) => columns.some((c) => row[c] !== page[i]?.[c]))
			if (differing.length) {
				differences.push(`${table}: ${differing.length} rows differ`)
			}
			start = end
		}
	}
	const titles = await source(`SELECT title FROM ${SEARCH}`)
	const word = titles
		.map((row) => row.title.match(/\p{L}{3,}/u)?.[0])
		.find(Boolean)
	if (word) {
		const search = `SELECT rowid AS id FROM ${SEARCH} WHERE ${SEARCH} MATCH '"${word}"' ORDER BY rowid`
		const ids = async (run) => (await run(search)).map((row) => row.id).join()
		if ((await ids(source)) !== (await ids(query))) {
			differences.push('search: different results')
		}
	}
	return differences
}
