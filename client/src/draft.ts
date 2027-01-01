import { flushSync } from 'react-dom'
import { SHARED_SLUG } from '../../src/service/shared'
import type { Doc, Project } from './api'
import { navigate } from './router'
import { readStored, RECENT_PROJECT } from './storage'

export type Target = {
	project?: string
	folderId?: string | null
	collectionId?: string | null
}

let opened = 0
const nextKey = () => `new-${Date.now().toString(36)}-${++opened}`

// Loaded at /new itself: a page of its own, not one left unsent that way before
const entry = history.state as { draft?: string } | null
if (location.pathname === '/new' && !entry?.draft) {
	history.replaceState({ ...entry, draft: nextKey() }, '')
}

// Rendered at once, so the title can take focus within the tap on iOS
export function openNew(
	{ project, folderId, collectionId }: Target,
	key = nextKey(),
) {
	const query = new URLSearchParams({
		...(project && { project }),
		...(collectionId
			? { collection: collectionId }
			: folderId && { folder: folderId }),
	})
	const to = query.size ? `/new?${query}` : '/new'
	flushSync(() => navigate(to, false, { draft: key }))
}

export function defaultProject(projects: Project[]) {
	const usable = projects.filter((p) => p.status === 'active')
	const recent = readStored(RECENT_PROJECT)
	return (
		usable.find((p) => p.slug === recent) ??
		usable.find((p) => p.slug !== SHARED_SLUG) ??
		projects[0]
	)?.slug
}

// The page that /new is about to make
export function blankDoc(): Doc {
	const query = new URLSearchParams(location.search)
	const collection = query.get('collection')
	return {
		id: '',
		title: '',
		version: 0,
		project: query.get('project') ?? readStored(RECENT_PROJECT) ?? '',
		folder: null,
		folderId: collection ? null : query.get('folder'),
		collection: collection ? { id: collection, name: '', fields: [] } : null,
		tags: [],
		properties: {},
		updated_by: '',
		updated_at: new Date().toISOString(),
		archived_at: null,
		body: '',
	}
}
