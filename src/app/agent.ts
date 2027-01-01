const KNOWN: [RegExp, string][] = [
	[/opencode/i, 'OpenCode'],
	[/claude-(code|cli)/i, 'Claude Code'],
	[/claude-ai/i, 'Claude'],
	[/codex/i, 'Codex'],
	[/cursor/i, 'Cursor'],
]

const MAX_NAME = 40

// Both are the client's own words
export function agentName(
	clientName: string | undefined,
	userAgent: string | undefined,
): string {
	const given = [
		...(clientName ?? '')
			.slice(0, 200)
			.replace(/[\p{Cc}\p{Cf}]/gu, '')
			.trim(),
	]
		.slice(0, MAX_NAME)
		.join('')
	const said = given || (userAgent ?? '')
	const known = KNOWN.find(([pattern]) => pattern.test(said))
	return known?.[1] ?? (given || 'Agent')
}
