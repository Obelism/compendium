import type { Context } from 'hono'
import { createMiddleware } from 'hono/factory'
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose'
import type { AppEnv } from './types'

const remoteKeys = new Map<string, JWTVerifyGetKey>()

function keysFor(teamDomain: string): JWTVerifyGetKey {
	let keys = remoteKeys.get(teamDomain)
	if (!keys) {
		keys = createRemoteJWKSet(new URL(teamDomain + '/cdn-cgi/access/certs'))
		remoteKeys.set(teamDomain, keys)
	}
	return keys
}

export async function verifyAccessToken(
	token: string,
	options: { teamDomain: string; audience: string; keys: JWTVerifyGetKey },
): Promise<{ email: string } | null> {
	try {
		const { payload } = await jwtVerify(token, options.keys, {
			issuer: options.teamDomain,
			audience: options.audience,
			algorithms: ['RS256'],
		})
		const email = payload.email
		return typeof email === 'string' && email !== '' ? { email } : null
	} catch {
		return null
	}
}

const isLocalHost = (host: string) =>
	host === 'localhost' || host.endsWith('.localhost')

// Invalid entries are dropped, so a typo narrows access instead of widening it
function configuredOrigins(env: Env): URL[] {
	return (env.APP_ORIGINS ?? '').split(',').flatMap((entry) => {
		try {
			const url = new URL(entry.trim())
			return /^https?:$/.test(url.protocol) ? [url] : []
		} catch {
			return []
		}
	})
}

// Access mode may leave APP_ORIGINS empty: Cloudflare routes only our hosts
export function allowedOrigins(c: Context<AppEnv>): URL[] {
	const configured = configuredOrigins(c.env)
	if (configured.length || c.env.AUTH_MODE === 'trusted') return configured
	return [new URL(new URL(c.req.url).origin)]
}

function requestOrigin(c: Context<AppEnv>, origins: URL[]): URL | undefined {
	const host = c.req.header('Host') ?? new URL(c.req.url).host
	return origins.find((origin) => {
		try {
			return new URL(`${origin.protocol}//${host}`).host === origin.host
		} catch {
			return false
		}
	})
}

// Configured first: behind a TLS proxy the request itself says http
export function publicOrigin(c: Context<AppEnv>): string {
	const origins = allowedOrigins(c)
	const url = requestOrigin(c, origins) ?? origins[0] ?? new URL(c.req.url)
	return url.origin
}

// DNS rebinding: a foreign name resolving to us arrives with its own Host
const knownHost = (c: Context<AppEnv>, origins: URL[]) =>
	requestOrigin(c, origins) !== undefined

const refuse = (c: Context<AppEnv>, error: string, message: string) =>
	c.json({ error, message }, 403)

const denied = (c: Context<AppEnv>) =>
	refuse(c, 'unauthenticated', 'Authentication required')

function logConfigError(event: string) {
	console.error(JSON.stringify({ level: 'error', event }))
}

// The web app says who typed what it writes, as another may have signed in
export const requireExpectedUser = createMiddleware<AppEnv>(async (c, next) => {
	const expected = c.req.header('X-Expected-User')
	if (expected && expected !== encodeURIComponent(c.get('user'))) {
		return c.json(
			{ error: 'other_user', message: 'Someone else is signed in' },
			401,
		)
	}
	return next()
})

export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
	const { AUTH_MODE, ACCESS_TEAM_DOMAIN, ACCESS_AUD, DEV_USER_EMAIL } = c.env

	if (AUTH_MODE === 'trusted') {
		if (!knownHost(c, configuredOrigins(c.env))) {
			return refuse(
				c,
				'bad_host',
				`Host "${c.req.header('Host') ?? ''}" is not one of APP_ORIGINS. Add the origin you use to APP_ORIGINS and restart.`,
			)
		}
		c.set('user', c.env.OWNER_NAME?.trim() || 'owner')
		return next()
	}
	if (AUTH_MODE && AUTH_MODE !== 'access') {
		logConfigError('unknown_auth_mode')
		return denied(c)
	}

	if (
		DEV_USER_EMAIL &&
		isLocalHost(new URL(c.req.url).hostname) &&
		configuredOrigins(c.env).every((origin) => isLocalHost(origin.hostname))
	) {
		c.set('user', DEV_USER_EMAIL)
		return next()
	}

	let keys: JWTVerifyGetKey
	try {
		if (!ACCESS_TEAM_DOMAIN || !ACCESS_AUD) throw new Error()
		keys = keysFor(ACCESS_TEAM_DOMAIN)
	} catch {
		logConfigError('access_not_configured')
		return denied(c)
	}

	const token = c.req.header('Cf-Access-Jwt-Assertion')
	if (!token) return denied(c)
	const user = await verifyAccessToken(token, {
		teamDomain: ACCESS_TEAM_DOMAIN,
		audience: ACCESS_AUD,
		keys,
	})
	if (!user) return denied(c)

	c.set('user', user.email)
	return next()
})

export const badOrigin = (c: Context<AppEnv>) =>
	refuse(
		c,
		'bad_origin',
		`Origin "${c.req.header('Origin') ?? ''}" is not allowed. Add the origin you use to APP_ORIGINS and restart.`,
	)

export const originAllowed = (c: Context<AppEnv>, origin: string) =>
	allowedOrigins(c).some((allowed) => allowed.origin === origin)

export const requireSameOrigin = createMiddleware<AppEnv>(async (c, next) => {
	const method = c.req.method
	if (method !== 'GET' && method !== 'HEAD') {
		if (!originAllowed(c, c.req.header('Origin') ?? '')) return badOrigin(c)
	}
	return next()
})

// MCP clients send no Origin; browsers always do on cross-origin requests
export const refuseForeignOrigin = createMiddleware<AppEnv>(async (c, next) => {
	const origin = c.req.header('Origin')
	if (origin !== undefined && !originAllowed(c, origin)) return badOrigin(c)
	return next()
})
