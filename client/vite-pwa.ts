// Builds what makes the web app installable: icons, manifest and service worker
import { readFileSync } from 'node:fs'
import type { Plugin } from 'vite'
import { serviceWorker } from './src/pwa/build'

// Inline: phones fetch icons without cookies, which Cloudflare Access refuses
const icon = (name: string) =>
	`data:image/png;base64,${readFileSync(new URL(`./icons/${name}.png`, import.meta.url), 'base64')}`

// true ships kill.js, which takes the service worker off every device
const KILL = false

// The Worker puts the instance's name in
const manifest = () => ({
	id: '/',
	name: 'Compendium',
	short_name: 'Compendium',
	start_url: '/',
	scope: '/',
	display: 'standalone',
	// --paper in tokens.css; the page's theme-color covers dark mode
	background_color: '#f2f0ec',
	theme_color: '#f2f0ec',
	icons: [
		{ name: 'icon-192', size: 192, purpose: 'any' },
		{ name: 'icon-512', size: 512, purpose: 'any' },
		{ name: 'maskable-512', size: 512, purpose: 'maskable' },
	].map(({ name, size, purpose }) => ({
		src: icon(name),
		sizes: `${size}x${size}`,
		type: 'image/png',
		purpose,
	})),
})

export function pwa(): Plugin {
	return {
		name: 'pwa',
		apply: 'build',
		// After index.html is in the bundle
		enforce: 'post',
		transformIndexHtml: () => [
			{
				tag: 'link',
				attrs: { rel: 'apple-touch-icon', href: icon('apple-touch-icon') },
				injectTo: 'head',
			},
		],
		async generateBundle(_, bundle) {
			const page = bundle['index.html']
			if (page?.type !== 'asset') return this.error('No index.html')
			this.emitFile({
				type: 'asset',
				fileName: 'manifest.webmanifest',
				source: JSON.stringify(manifest()),
			})
			this.emitFile({
				type: 'asset',
				fileName: 'sw.js',
				source: await serviceWorker(
					readFileSync(
						new URL(`./src/pwa/${KILL ? 'kill' : 'sw'}.js`, import.meta.url),
						'utf8',
					),
					Object.keys(bundle),
					String(page.source),
				),
			})
		},
	}
}
