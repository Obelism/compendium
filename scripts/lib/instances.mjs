import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '../..')

function parse(name, text) {
	const { config, error } = ts.parseConfigFileTextToJson(name, text)
	if (error) {
		const reason = ts.flattenDiagnosticMessageText(error.messageText, ' ')
		throw new Error(`${name} can't be read: ${reason}`)
	}
	return config
}

// Arguments that point Wrangler at one instance. Wrangler can't combine
// config files, and deploys the top level when it doesn't know an --env
export function instanceArgs(name, dir = root) {
	if (!/^[\w-]+$/.test(name)) throw new Error(`Invalid name: ${name}`)
	const file = join(dir, 'instances.jsonc')
	let instances = {}
	if (process.env.INSTANCES) {
		instances = parse('INSTANCES', process.env.INSTANCES)
	} else if (existsSync(file)) {
		instances = parse('instances.jsonc', readFileSync(file, 'utf8'))
	}
	if (!Object.hasOwn(instances, name)) {
		throw new Error(`No instance "${name}" in INSTANCES or instances.jsonc`)
	}
	const shared = parse(
		'wrangler.jsonc',
		readFileSync(join(dir, 'wrangler.jsonc'), 'utf8'),
	)
	// Next to wrangler.jsonc, as paths in it are relative
	const config = join(dir, `wrangler.${name}.json`)
	writeFileSync(
		config,
		JSON.stringify({ ...shared, env: { [name]: instances[name] } }, null, '\t'),
	)
	return ['--config', config, '--env', name]
}
