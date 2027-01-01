// Wrangler for one instance: `npm run instance -- <name> <wrangler command>`
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { root } from './lib/backup.mjs'
import { instanceArgs } from './lib/instances.mjs'

const [name, ...command] = process.argv.slice(2)
try {
	if (!name || !command.length) {
		throw new Error('Pass an instance name and a wrangler command')
	}
	const { status } = spawnSync(
		process.execPath,
		[
			join(root, 'node_modules/wrangler/bin/wrangler.js'),
			...command,
			...instanceArgs(name),
		],
		{ cwd: root, stdio: 'inherit' },
	)
	process.exitCode = status ?? 1
} catch (error) {
	console.error(error.message)
	process.exitCode = 1
}
