import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { pwa } from './client/vite-pwa'

export default defineConfig({
	root: 'client',
	plugins: [react(), pwa()],
	build: {
		outDir: '../dist/client',
		emptyOutDir: true,
		// The CSP allows fonts from 'self' only, not data: URIs
		assetsInlineLimit: 0,
	},
})
