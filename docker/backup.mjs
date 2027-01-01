// `node docker/backup.mjs` keeps the backup; `--daily` prunes to the newest 14
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { backupDir, backups, snapshot } from './database.mjs'

const KEEP_DAILY = 14
const daily = process.argv.includes('--daily')

console.log(`Backup written to ${snapshot(daily ? 'daily' : 'manual')}`)

if (daily) {
	for (const name of backups('daily').slice(0, -KEEP_DAILY)) {
		rmSync(join(backupDir, name))
	}
}
