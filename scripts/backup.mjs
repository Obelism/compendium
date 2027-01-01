// `npm run backup -- --env <name> [--out <dir>] [--keep <n>]`
import { parseArgs } from 'node:util'
import {
	checkEnvName,
	createBackup,
	formatCounts,
	prepareDir,
	prune,
	wrangler,
} from './lib/backup.mjs'
import { instanceArgs } from './lib/instances.mjs'

process.umask(0o077)

try {
	const { values } = parseArgs({
		options: {
			env: { type: 'string' },
			out: { type: 'string' },
			keep: { type: 'string' },
		},
	})
	const { env } = values
	if (!env) throw new Error('Pass --env <name>')
	checkEnvName(env)
	const keep = values.keep === undefined ? null : Number(values.keep)
	if (keep !== null && !(Number.isInteger(keep) && keep >= 1)) {
		throw new Error('--keep takes a whole number of at least 1')
	}
	const target = ['DB', ...instanceArgs(env), '--remote']
	const dir = prepareDir(values.out)
	const { file, counts } = await createBackup({
		dir,
		env,
		exportTo: (output) =>
			wrangler([
				...['d1', 'export', ...target],
				'--compatibility=sqlite3_cli_only',
				`--output=${output}`,
			]),
		query: async (sql) =>
			JSON.parse(
				await wrangler([
					...['d1', 'execute', ...target],
					...['--json', '--command', sql],
				]),
			)[0].results,
	})
	console.log(`Backup written to ${file}\n${formatCounts(counts)}`)
	if (keep !== null) {
		for (const name of prune(dir, env, keep)) console.log(`Removed ${name}`)
	}
} catch (error) {
	console.error(`Backup failed: ${error.message}`)
	process.exitCode = 1
}
