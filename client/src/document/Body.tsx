import {
	Component,
	lazy,
	Suspense,
	useLayoutEffect,
	useState,
	type ReactNode,
	type RefObject,
} from 'react'
import type { Project } from '../api'
import type { EditorHandle } from '../editor'
import { local } from '../local'
import { search } from '../local/search'
import { recentDocuments } from '../local/views'
import { Markdown } from '../Markdown'
import { useProjects } from '../projects'
import { navigate } from '../router'
import { Notice } from '../ui'

let loaded: typeof import('../editor') | undefined

// Ahead of time, so a new page can take the body's first keystroke
export const loadEditor = () =>
	import('../editor').then((module) => (loaded = module))

const lazily = {
	MarkdownEditor: lazy(loadEditor),
	EditorToolbar: lazy(() =>
		import('../editor').then((module) => ({ default: module.EditorToolbar })),
	),
}

async function searchPages(
	query: string,
	current: { id: string; project: string },
	projects: Project[],
) {
	const { copy } = local.state
	if (!copy) return []
	const found = query
		? search(copy, query, { project: current.project, limit: 8 }).results
		: recentDocuments(copy, 8)
	return found
		.filter((page) => page.id !== current.id)
		.map(({ id, title, project, folder }) => ({
			id,
			title,
			where: [projects.find((p) => p.slug === project)?.name ?? project, folder]
				.filter(Boolean)
				.join(' / '),
		}))
}

// The chunk may be gone after a deploy, or the network after loading
class Fallback extends Component<
	{ text: string; children: ReactNode },
	{ failed: boolean }
> {
	state = { failed: false }
	static getDerivedStateFromError = () => ({ failed: true })
	render() {
		if (!this.state.failed) return this.props.children
		return (
			<>
				<Notice tone="error">
					The editor could not load. Reload the page to edit.
				</Notice>
				<Markdown text={this.props.text} demote />
			</>
		)
	}
}

export type Plain = {
	ref: RefObject<HTMLTextAreaElement | null>
	// The editor is taking over from a field that had focus
	onHandOver: (at: number) => void
}

// Takes the typing of a new page until the editor is there
function PlainText({
	value,
	onChange,
	plain: { ref, onHandOver },
}: {
	value: string
	onChange: (value: string) => void
	plain: Plain
}) {
	useLayoutEffect(() => {
		const field = ref.current
		return () => {
			if (field && document.activeElement === field) {
				onHandOver(field.selectionStart)
			}
		}
	}, [])
	return (
		<textarea
			ref={ref}
			className="document-plain"
			aria-label="Page body (Markdown)"
			placeholder="Write in Markdown"
			value={value}
			onChange={(event) => onChange(event.target.value)}
		/>
	)
}

export function Body({
	id,
	project,
	value,
	readOnly,
	editor,
	onEditor,
	onChange,
	onFocusChange,
	plain,
}: {
	id: string
	project: string
	value: string
	readOnly: boolean
	editor: EditorHandle | null
	onEditor: (editor: EditorHandle | null) => void
	onChange: (value: string) => void
	onFocusChange: (focused: boolean) => void
	plain?: Plain
}) {
	const projects = useProjects()
	// Lazy suspends once even when the chunk is there
	const [{ MarkdownEditor, EditorToolbar }] = useState(() => loaded ?? lazily)
	return (
		<Fallback text={value}>
			<Suspense
				fallback={
					plain && !readOnly ? (
						<PlainText value={value} onChange={onChange} plain={plain} />
					) : (
						<div className="document-loading">
							<Markdown text={value} demote />
						</div>
					)
				}
			>
				<MarkdownEditor
					ref={onEditor}
					value={value}
					readOnly={readOnly}
					placeholder={readOnly ? 'No text yet.' : undefined}
					onChange={onChange}
					onFocusChange={onFocusChange}
					onNavigate={navigate}
					searchPages={(query) => searchPages(query, { id, project }, projects)}
				/>
				<EditorToolbar editor={editor} />
			</Suspense>
		</Fallback>
	)
}
