import type { Folder, Tree } from './api'
import { FolderTile, Icon } from './icons'
import { Row } from './Overview'
import { shortDate } from './when'

export const folderHref = (tree: Tree, id: string) =>
	`/p/${tree.project.slug}/f/${id}`

export const count = (n: number, noun: string) =>
	`${n} ${noun}${n === 1 ? '' : 's'}`

export const pagesIn = (tree: Tree, id: string): number =>
	tree.documents.filter((d) => d.folderId === id).length +
	tree.folders
		.filter((f) => f.parentId === id)
		.reduce((sum, f) => sum + pagesIn(tree, f.id), 0)

export function FolderRows({
	tree,
	folders,
	described,
}: {
	tree: Tree
	folders: Folder[]
	described?: boolean
}) {
	return folders.map((folder) => (
		<Row
			key={folder.id}
			href={folderHref(tree, folder.id)}
			icon={<FolderTile folder={folder} />}
			title={folder.name}
			detail={described && folder.description}
			tooltip={folder.description}
			meta={count(pagesIn(tree, folder.id), 'page')}
		/>
	))
}

export function PageRows({ documents }: { documents: Tree['documents'] }) {
	return documents.map((d) => (
		<Row
			key={d.id}
			href={`/d/${d.id}`}
			icon={<Icon name="document" size={16} />}
			title={d.title}
			meta={<time dateTime={d.updated_at}>{shortDate(d.updated_at)}</time>}
		/>
	))
}

export function CollectionRows({
	tree,
	collections,
}: {
	tree: Tree
	collections: Tree['collections']
}) {
	return collections.map((c) => (
		<Row
			key={c.id}
			href={`/p/${tree.project.slug}/c/${c.id}`}
			icon={<Icon name="collection" size={16} />}
			title={c.name}
			detail={c.description}
			tooltip={c.description}
			meta={count(c.rows ?? 0, 'row')}
		/>
	))
}
