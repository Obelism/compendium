import { useState } from 'react'
import { api, enc, message, type Folder, type Tree } from './api'
import { usePlace } from './crumbs'
import { FolderDialog, NewCollection } from './dialogs'
import { FolderTile } from './icons'
import { CollectionRows, folderHref, FolderRows, PageRows } from './lists'
import { Overview, Section } from './Overview'
import { refresh } from './local'
import { navigate } from './router'
import { Page } from './TopBar'
import { Notice } from './ui'

export function FolderPage({ tree, folder }: { tree: Tree; folder: Folder }) {
	const slug = tree.project.slug
	const { crumbs, tile } = usePlace(slug, tree, folder.id)
	const [dialog, setDialog] = useState<'folder' | 'collection' | 'edit'>()
	const [error, setError] = useState('')
	const close = () => setDialog(undefined)
	const folders = tree.folders.filter((f) => f.parentId === folder.id)
	const collections = tree.collections.filter((c) => c.folderId === folder.id)
	const documents = tree.documents.filter((d) => d.folderId === folder.id)

	const remove = async () => {
		if (!confirm(`Delete the folder "${folder.path}"?`)) return
		setError('')
		try {
			await api(`/projects/${enc(slug)}/folders/${folder.id}`, 'DELETE')
			await refresh()
			navigate(
				folder.parentId ? folderHref(tree, folder.parentId) : `/p/${slug}`,
				true,
			)
		} catch (thrown) {
			setError(message(thrown))
		}
	}

	return (
		<Page
			wide
			crumbs={crumbs}
			tile={tile}
			menu={[
				{ label: 'New folder', onSelect: () => setDialog('folder') },
				{ label: 'New collection', onSelect: () => setDialog('collection') },
				{ label: 'Edit folder', onSelect: () => setDialog('edit') },
				{ label: 'Delete folder', onSelect: remove, danger: true },
			]}
		>
			<Overview>
				<header className="intro">
					<h1 className="with-tile">
						<FolderTile folder={folder} size="large" />
						<span>{folder.name}</span>
					</h1>
					{folder.description && <p>{folder.description}</p>}
				</header>
				{error && <Notice tone="error">{error}</Notice>}

				{!!folders.length && (
					<Section title="Folders">
						<ul className="entries">
							<FolderRows tree={tree} folders={folders} described />
						</ul>
					</Section>
				)}
				{!!collections.length && (
					<Section title="Collections">
						<ul className="entries">
							<CollectionRows tree={tree} collections={collections} />
						</ul>
					</Section>
				)}
				{!!documents.length && (
					<Section title="Pages">
						<ul className="entries">
							<PageRows documents={documents} />
						</ul>
					</Section>
				)}
				{!folders.length && !collections.length && !documents.length && (
					<p className="empty">This folder is empty.</p>
				)}
			</Overview>

			{dialog === 'folder' && (
				<FolderDialog tree={tree} parentId={folder.id} onClose={close} />
			)}
			{dialog === 'collection' && (
				<NewCollection tree={tree} folderId={folder.id} onClose={close} />
			)}
			{dialog === 'edit' && (
				<FolderDialog tree={tree} folder={folder} onClose={close} />
			)}
		</Page>
	)
}
