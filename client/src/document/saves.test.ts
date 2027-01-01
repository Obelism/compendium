import { expect, it, vi } from 'vitest'

it('keeps the keepalive writes in flight within the budget', async () => {
	vi.stubGlobal('addEventListener', () => {})
	vi.stubGlobal('document', { addEventListener: () => {} })
	const sent: { keepalive?: boolean; answer: () => void }[] = []
	vi.stubGlobal(
		'fetch',
		(_: string, init: RequestInit) =>
			new Promise<Response>((resolve) =>
				sent.push({
					keepalive: init.keepalive,
					answer: () => resolve(new Response('{}')),
				}),
			),
	)
	const { saves } = await import('./saves')
	const patch = () =>
		saves.backend.patch('a', {
			base_version: 1,
			write_id: 'w',
			body: 'x'.repeat(40_000),
		})

	const first = patch()
	// Sent all the same, without the promise that it outlives the page
	const second = patch()
	expect(sent.map((s) => s.keepalive)).toEqual([true, false])
	for (const request of sent) request.answer()
	await Promise.all([first, second])

	const third = patch()
	expect(sent[2]?.keepalive).toBe(true)
	sent[2]?.answer()
	await third
	vi.unstubAllGlobals()
})
