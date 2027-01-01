// `node docker/restore.mjs <file in backups>`, with the server stopped
import { copyFileSync, existsSync, rmSync } from 'node:fs'
import { basename, join } from 'node:path'
import {
	backupDir,
	databaseFile,
	openDatabase,
	serverIsRunning,
	snapshot,
} from './database.mjs'

function check(file) {
	const db = openDatabase(file, { readOnly: true })
	try {
		const result = db.prepare('PRAGMA integrity_check').get()
		if (result.integrity_check !== 'ok')
			throw new Error('integrity check failed')
		db.prepare('SELECT 1 FROM documents LIMIT 1').all()
	} finally {
		db.close()
	}
}

function main() {
	const name = process.argv[2]
	if (!name)
		throw new Error('Usage: node docker/restore.mjs <backup file name>')
	const source = join(backupDir, basename(name))
	if (!existsSync(source)) throw new Error(`No such backup: ${source}`)
	if (serverIsRunning()) {
		throw new Error('The server is running; stop it first')
	}
	const target = databaseFile()
	if (!target) throw new Error('Start the server once before restoring')
	check(source)
	console.log(`Current data saved to ${snapshot('pre-restore')}`)
	// A leftover write-ahead log would be replayed over the restored file
	for (const suffix of ['', '-wal', '-shm']) {
		rmSync(target + suffix, { force: true })
	}
	copyFileSync(source, target)
	console.log(`Restored ${basename(source)}`)
}

try {
	main()
} catch (error) {
	console.error(error.message)
	process.exit(1)
}
