import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, beforeEach, test } from 'node:test'
import { instanceArgs } from '../lib/instances.mjs'

const dir = mkdtempSync(join(tmpdir(), 'kb-instances-test-'))
const before = process.env.INSTANCES
after(() => {
	rmSync(dir, { recursive: true, force: true })
	if (before === undefined) delete process.env.INSTANCES
	else process.env.INSTANCES = before
})
beforeEach(() => {
	delete process.env.INSTANCES
	rmSync(join(dir, 'instances.jsonc'), { force: true })
})

writeFileSync(
	join(dir, 'wrangler.jsonc'),
	'{ "name": "app", "main": "src/index.ts", // shared\n }',
)
const own = (text) => writeFileSync(join(dir, 'instances.jsonc'), text)
const written = (name) =>
	JSON.parse(readFileSync(join(dir, `wrangler.${name}.json`), 'utf8'))

test('adds only the named instance to the shared config', () => {
	own('{ "one": { "name": "app-one" }, /* other */ "two": {}, }')
	assert.deepEqual(instanceArgs('one', dir), [
		'--config',
		join(dir, 'wrangler.one.json'),
		'--env',
		'one',
	])
	assert.deepEqual(written('one'), {
		name: 'app',
		main: 'src/index.ts',
		env: { one: { name: 'app-one' } },
	})
})

test('prefers INSTANCES over the file', () => {
	own('{ "one": { "name": "file" } }')
	process.env.INSTANCES = '{ "one": { "name": "variable" } }'
	instanceArgs('one', dir)
	assert.equal(written('one').env.one.name, 'variable')
})

test('refuses an unknown instance, a bad name and broken settings', () => {
	assert.throws(() => instanceArgs('one', dir), /No instance "one"/)
	own('{ "one": {} }')
	assert.throws(() => instanceArgs('toString', dir), /No instance/)
	assert.throws(() => instanceArgs('../one', dir), /Invalid name/)
	own('{ "one": ')
	assert.throws(() => instanceArgs('one', dir), /instances.jsonc can't be read/)
})
