// Serves the production build in workerd, the runtime Cloudflare uses
import { execFile } from 'node:child_process'
import { mkdirSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { convertV4MiniflareOptions, Miniflare } from 'miniflare'
import {
	appDir,
	backupDir,
	backups,
	databaseFile,
	dataDir,
	migrate,
	startHeartbeat,
} from './database.mjs'

const env = process.env
const host = env.LISTEN_HOST || '0.0.0.0'
const port = Number(env.LISTEN_PORT || 8420)

const VARS = [
	'INSTANCE_NAME',
	'AUTH_MODE',
	'OWNER_NAME',
	'APP_ORIGINS',
	'ACCESS_TEAM_DOMAIN',
	'ACCESS_AUD',
]

function checkConfig() {
	const mode = env.AUTH_MODE || 'access'
	if (mode !== 'access' && mode !== 'trusted') {
		throw new Error(`AUTH_MODE must be "access" or "trusted", not "${mode}"`)
	}
	// Behind a proxy the request URL does not show the origin in the browser
	if (!env.APP_ORIGINS?.trim()) {
		throw new Error('APP_ORIGINS is required: the origins you open the app at')
	}
}

// Wrangler emits imported text files next to the bundle
function workerModules(dir) {
	const texts = readdirSync(dir).filter(
		(name) => name.endsWith('.md') && name !== 'README.md',
	)
	return [
		{ type: 'ESModule', path: join(dir, 'index.js') },
		...texts.map((name) => ({ type: 'Text', path: join(dir, name) })),
	]
}

function miniflare(listen) {
	const dist = join(appDir, 'dist')
	const options = convertV4MiniflareOptions({
		...listen,
		modules: workerModules(join(dist, 'worker')),
		modulesRoot: join(dist, 'worker'),
		compatibilityDate: '2026-12-11',
		compatibilityFlags: ['nodejs_compat'],
		d1Databases: { DB: 'knowledge-base' },
		durableObjects: { LIVE: { className: 'Live', useSQLite: true } },
		bindings: Object.fromEntries(
			VARS.map((name) => [name, env[name] ?? '']).concat([
				['INSTANCE_NAME', env.INSTANCE_NAME || 'Compendium'],
			]),
		),
		assets: {
			directory: join(dist, 'client'),
			binding: 'ASSETS',
			routerConfig: {
				invoke_user_worker_ahead_of_assets: true,
				has_user_worker: true,
			},
			assetConfig: { html_handling: 'none' },
		},
	})
	return new Miniflare({
		...options,
		resourcePersistencePath: dataDir,
		telemetry: { enabled: false },
	})
}

// The database file is created by workerd; migrate it before listening
async function prepareDatabase() {
	if (!databaseFile()) {
		const bootstrap = miniflare({ host: '127.0.0.1', port: 0 })
		try {
			const db = await bootstrap.getD1Database('DB')
			await db.prepare('SELECT 1').run()
		} finally {
			await bootstrap.dispose()
		}
	}
	migrate(databaseFile())
}

const DAY_MS = 24 * 60 * 60 * 1000

function backupIfDue() {
	const last = backups('daily').at(-1)
	const age = last
		? Date.now() - statSync(join(backupDir, last)).mtimeMs
		: Infinity
	if (age < DAY_MS) return
	const script = join(import.meta.dirname, 'backup.mjs')
	execFile(process.execPath, [script, '--daily'], (error, stdout, stderr) => {
		if (error) console.error(`Backup failed: ${stderr.trim()}`)
		else console.log(stdout.trim())
	})
}

checkConfig()
process.umask(0o077)
mkdirSync(dataDir, { recursive: true })
await prepareDatabase()

const server = miniflare({ host, port })
await server.ready
const stopHeartbeat = startHeartbeat()
console.log(`Listening on ${host}:${port}, data in ${dataDir}`)
backupIfDue()
const timer = setInterval(backupIfDue, 60 * 60 * 1000)

let stopping = false
async function stop(signal) {
	if (stopping) return
	stopping = true
	console.log(`${signal}: stopping`)
	clearInterval(timer)
	await server.dispose()
	stopHeartbeat()
	process.exit(0)
}
// Miniflare's own handlers exit at once, before the runtime has shut down
for (const signal of ['SIGTERM', 'SIGINT']) {
	process.removeAllListeners(signal)
	process.on(signal, stop)
}
