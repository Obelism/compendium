import path from 'node:path'
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

const worker = {
	plugins: [
		cloudflareTest(async () => {
			const migrations = await readD1Migrations(
				path.join(import.meta.dirname, 'migrations'),
			)
			return {
				wrangler: { configPath: './wrangler.jsonc' },
				miniflare: {
					// Migrated by its own test, from the first migration up
					d1Databases: ['MIGRATION_DB'],
					// Every var is pinned, so a local .env or .dev.vars changes nothing
					bindings: {
						TEST_MIGRATIONS: migrations,
						INSTANCE_NAME: 'Compendium',
						AUTH_MODE: 'access',
						OWNER_NAME: 'owner',
						APP_ORIGINS: '',
						ACCESS_TEAM_DOMAIN: '',
						ACCESS_AUD: '',
						DEV_USER_EMAIL: 'dev@example.com',
					},
					// Stands in for the built client
					assets: {
						directory: path.join(import.meta.dirname, 'test/assets'),
						binding: 'ASSETS',
						routerConfig: {
							has_user_worker: true,
							invoke_user_worker_ahead_of_assets: true,
						},
						assetConfig: { html_handling: 'none' },
					},
				},
			}
		}),
	],
	test: {
		name: 'worker',
		include: ['test/**/*.test.ts'],
		setupFiles: ['./test/apply-migrations.ts'],
	},
}

export default defineConfig({
	test: {
		projects: [
			worker,
			// The client's pure logic: no DOM
			{ test: { name: 'client', include: ['client/src/**/*.test.ts'] } },
		],
	},
})
