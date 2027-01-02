import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { execFile } from 'node:child_process'
import {
	mkdtempSync,
	readFileSync,
	readdirSync,
	rmSync,
	statSync,
	writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { after, describe, test } from 'node:test'
import { promisify } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import {
	ALL_TABLES,
	MAX_STATEMENT,
	checkTarget,
	compare,
	createBackup,
	load,
	prepareDir,
	prune,
	readBackup,
	root,
	toStatements,
	verify,
	wrangler,
} from '../lib/backup.mjs'

const work = mkdtempSync(join(tmpdir(), 'kb-backup-test-'))
after(() => rmSync(work, { recursive: true, force: true }))
process.env.XDG_CACHE_HOME = join(work, 'cache')

const migrations = readdirSync(join(root, 'migrations')).sort()

function migrated(names = migrations) {
	const db = new DatabaseSync(':memory:')
	db.exec(
		'CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT)',
	)
	for (const name of names) {
		db.exec(readFileSync(join(root, 'migrations', name), 'utf8'))
		db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name)
	}
	return db
}

const query = (db) => async (sql) => db.prepare(sql).all()

function insert(db, table, row) {
	const columns = Object.keys(row)
	db.prepare(
		`INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
	).run(...Object.values(row))
}

const at = '2026-01-02T03:04:05.006Z'
const awkward = `it's "quoted"; -- BEGIN TRANSACTION; COMMIT;\r\n\u0000after nul 🎉 é\n`
// Multi-byte characters at every offset around the chunk edges
const long = `${awkward}${'é€🎉a'.repeat(52_000)}`.slice(0, 260_000)

function filled() {
	const db = migrated()
	db.prepare("UPDATE projects SET description = ? WHERE slug = 'shared'").run(
		'd'.repeat(2_500),
	)
	const project = (id, slug, parent_id) =>
		insert(db, 'projects', {
			id,
			slug,
			name: slug,
			parent_id,
			created_at: at,
			updated_at: at,
		})
	project('zparent', 'parent', null)
	project('achild', 'child', 'zparent')
	const folder = (id, parent_id) =>
		insert(db, 'folders', {
			id,
			project_id: 'zparent',
			parent_id,
			name: id,
			name_key: id,
			created_at: at,
			updated_at: at,
		})
	folder('zroot', null)
	folder('mmid', 'zroot')
	folder('aleaf', 'mmid')
	insert(db, 'collections', {
		id: 'col',
		project_id: 'zparent',
		folder_id: 'aleaf',
		name: 'Decisions',
		name_key: 'decisions',
		fields: JSON.stringify([{ id: 'f1', name: 'Related', type: 'relation' }]),
		created_at: at,
		updated_at: at,
	})
	const document = (seq, id, row, search) => {
		const content = {
			title: `Delivery ${id}`,
			body: '',
			properties: '{}',
			tags: '[]',
			version: 1,
			...row,
		}
		insert(db, 'documents', {
			seq,
			id,
			project_id: 'zparent',
			write_id: `write-${id}`,
			created_by: 'a@example.com',
			updated_by: 'b@example.com',
			created_at: at,
			updated_at: at,
			...content,
		})
		for (let version = 1; version <= content.version; version++) {
			insert(db, 'revisions', {
				document_id: id,
				version,
				title: content.title,
				body: version === content.version ? content.body : awkward,
				properties: content.properties,
				tags: content.tags,
				author: 'a@example.com',
				source: version % 2 ? 'web' : 'mcp',
				created_at: at,
			})
		}
		insert(db, 'documents_fts', {
			rowid: seq,
			title: content.title,
			body: content.body,
			tags: '',
			props: '',
			...search,
		})
	}
	const huge = `${'€'.repeat(170_000)}abc`
	assert.equal(Buffer.byteLength(huge), 510_003)
	document(7, 'big', { body: huge, folder_id: 'aleaf', version: 3 })
	const properties = JSON.stringify({
		f1: ['big'],
		text: long.slice(0, 90_000),
	})
	document(
		3,
		'row',
		{ body: long, properties, collection_id: 'col', tags: '["a b"]' },
		{ tags: 'tag '.repeat(1_000), props: `unicorn ${long}` },
	)
	document(12, 'gone', { body: awkward, archived_at: at })
	document(13, 'empty', { title: "'" })
	insert(db, 'settings', {
		key: 'template',
		value: JSON.stringify({ folders: [], collections: ['Resources'] }),
		updated_at: at,
	})
	// Two logos as large as they are allowed to be
	const image = `data:image/png;base64,${'QUJD'.repeat(34_134)}`
	insert(db, 'settings', {
		key: 'logo',
		value: JSON.stringify({ light: image, dark: image }),
		updated_at: at,
	})
	return db
}

// Shaped like `wrangler d1 export --compatibility=sqlite3_cli_only`
function dump(db) {
	const schema = db
		.prepare(
			"SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY rowid",
		)
		.all()
	const rows = (name) => {
		const columns = db
			.prepare(`PRAGMA table_info(${name})`)
			.all()
			.map((column) => `"${column.name}"`)
		const values = columns.map(
			(c) =>
				`CASE typeof(${c}) WHEN 'text' THEN 'CAST(X''' || hex(${c}) || ''' AS TEXT)' ELSE quote(${c}) END`,
		)
		return db
			.prepare(`SELECT ${values.join(" || ',' || ")} AS v FROM ${name}`)
			.all()
			.map(
				(row) => `INSERT INTO ${name} (${columns.join()}) VALUES (${row.v});`,
			)
	}
	// The exporter writes a virtual table straight into the schema
	const table = ({ name, sql }) =>
		sql.startsWith('CREATE VIRTUAL')
			? [
					'PRAGMA writable_schema=ON;',
					`INSERT INTO sqlite_schema(type,name,tbl_name,rootpage,sql) VALUES ('table','${name}','${name}',0,'${sql.replaceAll("'", "''")}');`,
				]
			: [`${sql};`, ...rows(name)]
	return [
		'PRAGMA foreign_keys=OFF;',
		'BEGIN TRANSACTION;',
		...schema.filter((entry) => entry.type === 'table').flatMap(table),
		...schema.filter((e) => e.type === 'index').map((entry) => `${entry.sql};`),
		'PRAGMA writable_schema=OFF;',
		'COMMIT;',
	].join('\n')
}

const source = filled()
const sql = dump(source)

test('knows every table the migrations create', () => {
	const tables = migrated()
		.prepare(
			"SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'",
		)
		.all()
		.map((row) => row.name)
	assert.deepEqual(tables.sort(), [...ALL_TABLES].sort())
})

test('refuses an unknown table and missing revisions or search rows', () => {
	const broken = (statement) => {
		const db = load(sql)
		db.exec(statement)
		return () => verify(db)
	}
	assert.throws(broken('CREATE TABLE extra (id)'), /Unknown tables.*extra/)
	assert.throws(broken('DELETE FROM revisions WHERE version = 3'), /revision/)
	assert.throws(broken('DELETE FROM documents_fts WHERE rowid = 7'), /Search/)
})

test('restores every row into a fresh database', async () => {
	const backup = load(sql)
	assert.equal(verify(backup).documents, 4)
	const statements = toStatements(backup)
	for (const statement of statements) {
		assert.ok(Buffer.byteLength(statement) <= MAX_STATEMENT)
	}
	const target = migrated()
	await checkTarget(backup, query(target))
	for (const statement of statements) target.exec(statement)
	assert.deepEqual(await compare(source, query(target)), [])
	for (const table of [
		'projects',
		'folders',
		'documents',
		'revisions',
		'settings',
	]) {
		const rows = (db) =>
			db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()
		assert.deepEqual(rows(target), rows(source))
	}
	const found = target
		.prepare(
			"SELECT rowid AS id FROM documents_fts WHERE documents_fts MATCH 'unicorn'",
		)
		.all()
	assert.deepEqual(
		found.map((row) => row.id),
		[3],
	)
	assert.deepEqual(verify(target), verify(backup))

	target.exec("UPDATE documents SET title = 'x' WHERE id = 'big'")
	assert.deepEqual(await compare(source, query(target)), [
		'documents: 1 rows differ',
	])
})

test('refuses a target that is in use', async () => {
	const target = migrated()
	target.exec(
		"INSERT INTO projects (id, slug, name, created_at, updated_at) VALUES ('p', 'p', 'p', '', '')",
	)
	await assert.rejects(
		checkTarget(load(sql), query(target)),
		/not empty \(1 projects\)/,
	)
})

test('refuses a target whose shared project was edited', async () => {
	const target = migrated()
	target.exec("UPDATE projects SET name = 'Ours', updated_at = '2026'")
	await assert.rejects(checkTarget(load(sql), query(target)), /not empty/)
})

test('refuses differing migrations', async () => {
	const backup = load(sql)
	await assert.rejects(
		checkTarget(backup, query(migrated(migrations.slice(0, 1)))),
		/Not applied in the target: 0002_sub_projects\.sql/,
	)
	await assert.rejects(
		checkTarget(backup, query(new DatabaseSync(':memory:'))),
		/Not applied in the target: 0001_init\.sql/,
	)
	const newer = migrated()
	newer.exec("INSERT INTO d1_migrations (name) VALUES ('0003_new.sql')")
	await assert.rejects(
		checkTarget(backup, query(newer)),
		/Not in the backup: 0003_new\.sql/,
	)
})

test('writes a private backup, or nothing at all', async () => {
	const dir = prepareDir(join(work, 'out'))
	const live = migrated()
	const run = (content) =>
		createBackup({
			dir,
			env: 'test',
			at: new Date(at),
			exportTo: (file) => writeFileSync(file, content),
			query: query(live),
		})
	await assert.rejects(run(sql.slice(0, sql.length / 2)), /incomplete/)
	await assert.rejects(run('nonsense;\nPRAGMA writable_schema=OFF;\nCOMMIT;'))
	live.exec("UPDATE projects SET description = 'a' || char(0) || 'b'")
	await assert.rejects(run(sql), /NUL character.*projects rowid 1/)
	live.exec("UPDATE projects SET description = ''")
	assert.deepEqual(readdirSync(dir), [])
	const temporary = join(work, 'cache/knowledge-base')
	assert.deepEqual(readdirSync(temporary), [])

	const { file } = await run(sql)
	assert.deepEqual(readdirSync(dir), ['test-20260102T030405006Z.sql.gz'])
	assert.equal(statSync(dir).mode & 0o777, 0o700)
	assert.equal(statSync(file).mode & 0o777, 0o600)
	assert.equal(gunzipSync(readFileSync(file)).toString(), sql)

	const bytes = readFileSync(file)
	const bad = join(work, 'bad.sql.gz')
	writeFileSync(bad, bytes.subarray(0, bytes.length - 20))
	assert.throws(() => readBackup(bad))
	bytes[bytes.length >> 1] ^= 0xff
	writeFileSync(bad, bytes)
	assert.throws(() => readBackup(bad))
})

test('creates at most the last level of a chosen directory', () => {
	assert.throws(() => prepareDir(join(work, 'unmounted/backups')), /mounted/)
	assert.ok(!readdirSync(work).includes('unmounted'))
})

test('refuses a directory in the repository', () => {
	assert.throws(() => prepareDir(join(root, 'backups')), /repository/)
	assert.throws(() => prepareDir(root), /repository/)
})

test('prunes only the oldest backups of this environment', () => {
	const dir = mkdtempSync(join(work, 'prune-'))
	const name = (env, day) => `${env}-202601${day}T000000000Z.sql.gz`
	const others = [name('a-b', '01'), 'a-notes.sql.gz', `${name('a', '01')}.bak`]
	const mine = ['03', '01', '02'].map((day) => name('a', day))
	for (const file of [...others, ...mine]) writeFileSync(join(dir, file), '')
	assert.deepEqual(prune(dir, 'a', 2), [name('a', '01')])
	assert.deepEqual(prune(dir, 'a', 0), [name('a', '02')])
	assert.deepEqual(readdirSync(dir).sort(), [...others, name('a', '03')].sort())
})

describe('against local D1', () => {
	test('restores once, and only into an empty database', async () => {
		const config = join(work, 'wrangler.json')
		writeFileSync(
			config,
			JSON.stringify({
				name: 'restore-test',
				d1_databases: [
					{
						binding: 'DB',
						database_name: 'restore-test',
						database_id: 'restore-test',
						migrations_dir: join(root, 'migrations'),
					},
				],
			}),
		)
		const persist = join(work, 'state')
		await wrangler([
			...['d1', 'migrations', 'apply', 'restore-test', '--local'],
			...['--persist-to', persist, '--config', config],
		])
		const file = join(work, 'local.sql.gz')
		writeFileSync(file, gzipSync(sql))
		const restore = () =>
			promisify(execFile)(process.execPath, [
				join(root, 'scripts/restore.mjs'),
				file,
				...['--database', 'restore-test', '--local', '--persist-to', persist],
			])
		assert.match((await restore()).stdout, /Restored and compared/)
		await assert.rejects(restore(), /not empty/)
	})
})
