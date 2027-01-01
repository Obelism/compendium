// /api/health is exempt from the Host check, so this needs no configuration
const port = process.env.LISTEN_PORT || 8420
const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
	signal: AbortSignal.timeout(4000),
})
process.exit(res.ok ? 0 : 1)
