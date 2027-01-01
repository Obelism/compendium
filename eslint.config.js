import js from '@eslint/js'
import tseslint from 'typescript-eslint'

export default tseslint.config(
	{
		ignores: [
			'node_modules',
			'.wrangler',
			'dist',
			'data',
			'worker-configuration.d.ts',
		],
	},
	js.configs.recommended,
	tseslint.configs.strict,
	{
		rules: {
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', ignoreRestSiblings: true },
			],
		},
	},
	{
		files: ['client/src/pwa/*.js'],
		languageOptions: {
			globals: {
				self: 'readonly',
				caches: 'readonly',
				fetch: 'readonly',
				Response: 'readonly',
				URL: 'readonly',
				MessageChannel: 'readonly',
				setTimeout: 'readonly',
				clearTimeout: 'readonly',
				// Prepended by the build
				VERSION: 'readonly',
				FILES: 'readonly',
			},
		},
	},
	{
		files: ['scripts/**', 'docker/**'],
		languageOptions: {
			globals: {
				console: 'readonly',
				fetch: 'readonly',
				process: 'readonly',
				URL: 'readonly',
				AbortSignal: 'readonly',
				setInterval: 'readonly',
				clearInterval: 'readonly',
			},
		},
	},
)
