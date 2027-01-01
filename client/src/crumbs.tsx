import type { Doc, Folder, Tree } from './api'
import { FolderTile, ProjectTile } from './icons'
import { useProjects } from './projects'
import type { Crumb } from './TopBar'

// A document in a collection sits where the collection does
export const docFolder = (tree: Tree | undefined, doc: Doc) =>
	doc.collection
		? tree?.collections.find((c) => c.id === doc.collection?.id)?.folderId
		: doc.folderId

export function folderChain(tree: Tree, id: string | null): Folder[] {
	const folder = tree.folders.find((f) => f.id === id)
	return folder ? [...folderChain(tree, folder.parentId), folder] : []
}

export function usePlace(
	slug: string,
	tree?: Tree,
	folderId: string | null = null,
) {
	const projects = useProjects()
	const project = projects.find((p) => p.slug === slug)
	const parent = projects.find((p) => p.slug === project?.parent)
	const folders = tree?.project.slug === slug ? folderChain(tree, folderId) : []
	const name = project?.name ?? slug
	const crumbs: Crumb[] = [
		...(parent ? [{ label: parent.name, href: `/p/${parent.slug}` }] : []),
		{ label: name, href: `/p/${slug}` },
		...folders.map((f) => ({
			label: f.name,
			href: `/p/${slug}/f/${f.id}`,
			folder: true,
		})),
	]
	const tile = folders[0] ? (
		<FolderTile folder={folders[0]} size="small" />
	) : (
		<ProjectTile name={name} size="small" />
	)
	return { crumbs, tile }
}
