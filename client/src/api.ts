import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import type { Field, Value } from '../../src/service/field-types'
import { TAB } from './tab'

export type { Field, Value }
export type * from './local/types'

export class ApiError extends Error {
	constructor(
		readonly status: number,
		readonly code: string,
		message: string,
		readonly data: Record<string, unknown> = {},
	) {
		super(message)
	}
}

export const OFFLINE = 'This needs a connection.'

let signedOut = false
const watching = new Set<() => void>()

export const isSignedOut = () => signedOut

export function setSignedOut(next: boolean) {
	if (next === signedOut) return
	signedOut = next
	for (const listener of watching) listener()
}

export function watchSignedOut(listener: () => void) {
	watching.add(listener)
	return () => {
		watching.delete(listener)
	}
}

let currentUser: () => string | undefined = () => undefined

export const identify = (user: typeof currentUser) => {
	currentUser = user
}

export async function api<T>(
	path: string,
	method = 'GET',
	body?: unknown,
	// `user` made what is written, which the server refuses from anyone else
	{ user, ...init }: RequestInit & { user?: string } = {},
): Promise<T> {
	// The one POST that only reads
	const writes = method !== 'GET' && path !== '/sync/documents'
	const as = writes ? (user ?? currentUser()) : undefined
	const res = await fetch(`/api${path}`, {
		...init,
		method,
		// Access sends the signed out elsewhere; our own API never redirects
		redirect: 'manual',
		headers: {
			...(body !== undefined && { 'Content-Type': 'application/json' }),
			...(writes && { 'X-Tab': TAB }),
			...(as && { 'X-Expected-User': encodeURIComponent(as) }),
		},
		body: body === undefined ? undefined : JSON.stringify(body),
	}).catch((error: unknown) => {
		// Browsers say no more than "Failed to fetch"
		throw error instanceof TypeError
			? new TypeError(OFFLINE, { cause: error })
			: error
	})
	const data = await res.json().catch(() => null)
	if (data?.error === 'other_user') {
		throw new ApiError(401, 'other_user', data.message)
	}
	if (
		res.type === 'opaqueredirect' ||
		res.status === 401 ||
		data?.error === 'unauthenticated' ||
		// A sign-in page where JSON belongs
		(data === null && (res.ok || res.status === 403))
	) {
		setSignedOut(true)
		throw new ApiError(401, 'signed_out', 'You are signed out.')
	}
	if (res.ok) setSignedOut(false)
	if (!res.ok || data === null) {
		throw new ApiError(
			res.status,
			data?.error ?? 'error',
			data?.message ?? `Request failed (${res.status}). Reload the page.`,
			data ?? {},
		)
	}
	return data as T
}

export const enc = encodeURIComponent

export const message = (error: unknown) =>
	error instanceof Error ? error.message : 'Something went wrong'

let revision = 0
const listeners = new Set<() => void>()

// Fetches again what views have asked the server for
export function reload() {
	revision++
	for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
	listeners.add(listener)
	return () => listeners.delete(listener)
}

export function useData<T>(path: string | null) {
	const current = useSyncExternalStore(subscribe, () => revision)
	const [state, setState] = useState<{
		key: string
		data?: T
		error?: string
	}>({ key: '' })
	const key = String(path)
	const [attempt, setAttempt] = useState(0)

	useEffect(() => {
		if (path === null) return
		let stale = false
		api<T>(path).then(
			(data) => !stale && setState({ key, data }),
			(error) => !stale && setState({ key, error: message(error) }),
		)
		return () => {
			stale = true
		}
	}, [path, key, current, attempt])

	const fresh = state.key === key
	return {
		data: fresh ? state.data : undefined,
		error: fresh ? state.error : undefined,
		reload: useCallback(() => setAttempt((n) => n + 1), []),
	}
}
