// `npm run restore -- <file.sql.gz> --env <name> | --database <name> [--local] [--dry-run]`
import { writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import {
	checkEnvName,
	checkTarget,
	compare,
	formatCounts,
	readBackup,
	root,
	toStatements,
	verify,
	withTempDir,
	wrangler,
} from './lib/backup.mjs'
import { instanceArgs } from './lib/instances.mjs'

process.umask(0o077)

async function restore(db, values, work) {
	const { env, database, local } = values
	const target = [env ? 'DB' : database]
	target.push(local ? '--local' : '--remote')
	if (env) target.push(...instanceArgs(env))
	if (local) {
		const persist = values['persist-to'] ?? join(root, '.wrangler/state')
		target.push('--persist-to', resolve(persist))
	}
	// Local D1 only knows databases from a config; remote looks them up by name
	if (database && local) {
		const config = join(work, 'wrangler.json')
		writeFileSync(
			config,
			JSON.stringify({
				name: 'knowledge-base-restore',
				d1_databases: [
					{ binding: 'DB', database_name: database, database_id: database },
				],
			}),
		)
		target.push('--config', config)
	}
	const execute = (...args) => wrangler(['d1', 'execute', ...target, ...args])
	const query = async (sql) =>
		JSON.parse(await execute('--json', '--command', sql))[0].results

	await checkTarget(db, query)
	const sql = join(work, 'restore.sql')
	writeFileSync(sql, `${toStatements(db).join('\n')}\n`)
	await execute('--file', sql, '--yes')
	const differences = await compare(db, query)
	if (differences.length) {
		throw new Error(
			`The restored data differs from the backup:\n${differences.join('\n')}`,
		)
	}
}

try {
	const { values, positionals } = parseArgs({
		allowPositionals: true,
		options: {
			env: { type: 'string' },
			database: { type: 'string' },
			local: { type: 'boolean' },
			'persist-to': { type: 'string' },
			'dry-run': { type: 'boolean' },
		},
	})
	const [file, ...rest] = positionals
	if (!file || rest.length) throw new Error('Pass one backup file')
	const db = readBackup(file)
	const counts = verify(db)
	if (values['dry-run']) {
		console.log(`${file} is a valid backup\n${formatCounts(counts)}`)
	} else {
		const { env, database, local } = values
		if (!env === !database) {
			throw new Error('Pass either --env <name> or --database <name>')
		}
		if (values['persist-to'] && !local) {
			throw new Error('--persist-to only goes with --local')
		}
		checkEnvName(env ?? database)
		await withTempDir((work) => restore(db, values, work))
		console.log(
			`Restored and compared with the backup\n${formatCounts(counts)}`,
		)
	}
} catch (error) {
	console.error(`Restore failed: ${error.message}`)
	process.exitCode = 1
}
