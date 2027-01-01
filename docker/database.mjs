import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export const appDir = resolve(import.meta.dirname, '..')
export const dataDir = resolve(process.env.DATA_DIR || '/data')
export const backupDir = join(dataDir, 'backups')
const d1Dir = join(dataDir, 'd1')
const heartbeatFile = join(dataDir, 'server.alive')
const HEARTBEAT_MS = 2000

function sqliteFiles() {
	if (!existsSync(d1Dir)) return []
	return readdirSync(d1Dir, { recursive: true })
		.map(String)
		.filter(
			(name) => name.endsWith('.sqlite') && !name.endsWith('metadata.sqlite'),
		)
		.map((name) => join(d1Dir, name))
}

export function databaseFile() {
	const files = sqliteFiles()
	if (files.length > 1) {
		throw new Error(`Several databases under ${d1Dir}: ${files.join(', ')}`)
	}
	return files[0]
}

export function openDatabase(file, options = {}) {
	const db = new DatabaseSync(file, options)
	db.exec('PRAGMA busy_timeout = 5000')
	return db
}

export function migrate(file) {
	const db = openDatabase(file)
	try {
		db.exec(
			'CREATE TABLE IF NOT EXISTS d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL)',
		)
		const applied = new Set(
			db
				.prepare('SELECT name FROM d1_migrations')
				.all()
				.map((row) => row.name),
		)
		const directory = join(appDir, 'migrations')
		for (const name of readdirSync(directory).sort()) {
			if (!name.endsWith('.sql') || applied.has(name)) continue
			db.exec('BEGIN')
			try {
				db.exec(readFileSync(join(directory, name), 'utf8'))
				db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name)
				db.exec('COMMIT')
			} catch (error) {
				db.exec('ROLLBACK')
				throw new Error(`Migration ${name} failed: ${error.message}`, {
					cause: error,
				})
			}
			console.log(`Applied migration ${name}`)
		}
	} finally {
		db.close()
	}
}

// VACUUM INTO reads one consistent state while the server keeps writing
export function snapshot(prefix) {
	const source = databaseFile()
	if (!source) throw new Error('There is no database yet')
	mkdirSync(backupDir, { recursive: true, mode: 0o700 })
	const stamp = new Date().toISOString().replace(/[:.]/g, '-')
	const target = join(backupDir, `${prefix}-${stamp}.sqlite`)
	const partial = `${target}.partial`
	rmSync(partial, { force: true })
	const db = openDatabase(source)
	try {
		db.prepare('VACUUM INTO ?').run(partial)
	} finally {
		db.close()
	}
	chmodSync(partial, 0o600)
	renameSync(partial, target)
	return target
}

export const backups = (prefix) =>
	existsSync(backupDir)
		? readdirSync(backupDir)
				.filter(
					(name) => name.startsWith(`${prefix}-`) && name.endsWith('.sqlite'),
				)
				.sort()
		: []

// Lets a restore in another container see that the server is running
export function startHeartbeat() {
	const beat = () => {
		const at = new Date()
		if (existsSync(heartbeatFile)) utimesSync(heartbeatFile, at, at)
		else writeFileSync(heartbeatFile, '')
	}
	beat()
	const timer = setInterval(beat, HEARTBEAT_MS)
	return () => {
		clearInterval(timer)
		rmSync(heartbeatFile, { force: true })
	}
}

export const serverIsRunning = () =>
	existsSync(heartbeatFile) &&
	Date.now() - statSync(heartbeatFile).mtimeMs < HEARTBEAT_MS * 5
