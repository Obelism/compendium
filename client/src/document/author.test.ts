import { expect, it } from 'vitest'
import { label, who, type Revision } from './author'

const by = (author: string, source = 'web') => ({ author, source }) as Revision

it('names other people by the part of their address before the @', () => {
	expect(who(by('jo@example.com'), 'me@example.com')).toBe('jo')
	expect(label(by('jo@example.com'), 'me@example.com')).toBe('jo')
	expect(label(by('me@example.com'), 'me@example.com')).toBe('You')
	expect(label(by('me@example.com', 'mcp'), 'me@example.com')).toBe('An agent')
})
