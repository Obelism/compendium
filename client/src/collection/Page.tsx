import { useContext, useRef, useState, useSyncExternalStore } from 'react'
import { LIST_DEFAULT, LIST_MAX } from '../../../src/service/limits'
import { api, enc, message, type Tree } from '../api'
import { usePlace } from '../crumbs'
import { refresh, useView } from '../local'
import { queryCollection } from '../local/views'
import { navigate } from '../router'
import { Shell } from '../shell'
import { Page, Pending } from '../TopBar'
import { Notice } from '../ui'
import { EditCollection } from './EditCollection'
import {
	DEFAULT_SORT,
	lowerName,
	queryFilter,
	singular,
	type Filter,
	type Sort,
} from './format'
import { RowList, RowTable } from './Rows'
import { Toolbar } from './Toolbar'

const phone = matchMedia('(max-width: 899px)')

const usePhone = () =>
	useSyncExternalStore(
		(listener) => {
			phone.addEventListener('change', listener)
			return () => phone.removeEventListener('change', listener)
		},
		() => phone.matches,
	)

export function CollectionPage({
	project,
	id,
	tree,
}: {
	project: string
	id: string
	tree: Tree
}) {
	const [filters, setFilters] = useState<Filter[]>([])
	const [sort, setSort] = useState<Sort>(DEFAULT_SORT)
	const [search, setSearch] = useState('')
	const [limit, setLimit] = useState(LIST_DEFAULT)
	const [dialog, setDialog] = useState<'details' | 'fields'>()
	const { newPage, newLabel } = useContext(Shell)
	const [error, setError] = useState('')
	const small = usePhone()
	const count = useRef<HTMLParagraphElement>(null)
	const collection = tree.collections.find((c) => c.id === id)

	const query = search.trim()
	const active = [
		...filters.map((f) =>
			queryFilter(f, collection?.fields.find((x) => x.name === f.field)?.type),
		),
		...(query ? [{ field: 'title', op: 'contains', value: query }] : []),
	]
	const result = useView(
		(copy) => {
			try {
				return {
					data: queryCollection(copy, id, { filters: active, sort, limit }),
				}
			} catch (thrown) {
				// A filter or sort on a field that has gone
				return { error: message(thrown) }
			}
		},
		`rows ${id} ${JSON.stringify([active, sort, limit])}`,
	)
	const data = result?.data
	const titles = new Map(Object.entries(data?.related ?? {}))
	const { crumbs, tile } = usePlace(project, tree, collection?.folderId)

	if (!collection) return <Pending error="This collection no longer exists" />

	const one = singular(collection.name)
	const clear = () => {
		setFilters([])
		setSearch('')
	}

	const remove = async () => {
		if (!confirm(`Delete the collection "${collection.name}"?`)) return
		try {
			await api(`/projects/${enc(project)}/collections/${id}`, 'DELETE')
			await refresh()
			navigate(`/p/${project}`)
		} catch (thrown) {
			setError(message(thrown))
		}
	}

	const list = data && {
		name: collection.name,
		fields: collection.fields,
		rows: data.rows,
		titles,
	}

	return (
		<Page
			wide
			crumbs={[...crumbs, { label: collection.name }]}
			tile={tile}
			menu={[
				{ label: 'Edit fields', onSelect: () => setDialog('fields') },
				{ label: 'Rename or describe', onSelect: () => setDialog('details') },
				{ label: 'Delete collection', onSelect: remove, danger: true },
			]}
		>
			<h1>{collection.name}</h1>
			{collection.description && (
				<p className="collection-description">{collection.description}</p>
			)}
			<Toolbar
				project={project}
				name={collection.name}
				fields={collection.fields}
				filters={filters}
				onFilters={setFilters}
				sort={sort}
				onSort={setSort}
				search={search}
				onSearch={setSearch}
			/>
			{error && <Notice tone="error">{error}</Notice>}
			{result?.error && <Notice tone="error">{result.error}</Notice>}
			{!data || !list ? null : data.total === 0 ? (
				active.length ? (
					<div className="no-rows">
						<p role="status">No rows match.</p>
						<button type="button" onClick={clear}>
							Clear filters
						</button>
					</div>
				) : (
					<div className="no-rows">
						<p role="status">
							No {one ? lowerName(collection.name) : 'rows'} yet.
						</p>
						<button type="button" className="primary" onClick={newPage}>
							{newLabel}
						</button>
					</div>
				)
			) : (
				<>
					{small ? (
						<RowList {...list} />
					) : (
						<RowTable
							{...list}
							heading={
								one ? one.charAt(0).toUpperCase() + one.slice(1) : 'Title'
							}
							sort={sort}
							onSort={setSort}
						/>
					)}
					<div className="rows-foot">
						<p ref={count} role="status" tabIndex={-1}>
							{data.truncated && `${data.rows.length} of `}
							{data.total} {data.total === 1 ? 'row' : 'rows'}
						</p>
						{data.truncated && limit < LIST_MAX && (
							<button
								type="button"
								className="quiet"
								onClick={() => {
									// The button goes away with this click
									count.current?.focus({ preventScroll: true })
									setLimit(LIST_MAX)
								}}
							>
								Load more
							</button>
						)}
						{data.truncated && limit >= LIST_MAX && (
							<p>Filter to see the rest.</p>
						)}
					</div>
				</>
			)}
			{(dialog === 'details' || dialog === 'fields') && (
				<EditCollection
					part={dialog}
					project={project}
					tree={tree}
					collection={collection}
					onClose={() => setDialog(undefined)}
				/>
			)}
		</Page>
	)
}
