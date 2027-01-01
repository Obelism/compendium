import { exports } from 'cloudflare:workers'
import { expect } from 'vitest'

type Rpc = {
	result?: Record<string, unknown>
	error?: { message: string }
}

type ToolResult = {
	isError?: boolean
	content: { text: string }[]
}

let nextId = 1

export const post = (body: string) =>
	exports.default.fetch('http://localhost/mcp', {
		method: 'POST',
		headers: {
			// workerd leaves Host unset on constructed requests
			Host: 'localhost',
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			'MCP-Protocol-Version': '2025-06-18',
		},
		body,
	})

export async function rpc(method: string, params: unknown = {}) {
	const res = await post(
		JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
	)
	expect(res.status, method).toBe(200)
	const text = await res.text()
	const json = res.headers.get('content-type')?.includes('text/event-stream')
		? (text
				.split('\n')
				.filter((line) => line.startsWith('data:') && line.length > 6)
				.at(-1)
				?.slice(5) ?? '')
		: text
	const body = JSON.parse(json) as Rpc
	expect(body.error, method).toBeUndefined()
	return body.result ?? {}
}

export async function tool(name: string, args: Record<string, unknown> = {}) {
	const result = (await rpc('tools/call', {
		name,
		arguments: args,
	})) as ToolResult
	const text = result.content[0]?.text ?? ''
	return {
		isError: !!result.isError,
		text,
		data: text.startsWith('{') ? JSON.parse(text) : null,
	}
}

export async function ok(name: string, args: Record<string, unknown> = {}) {
	const result = await tool(name, args)
	expect(result.isError, `${name}: ${result.text}`).toBe(false)
	return result.data
}
