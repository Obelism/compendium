import { useData } from './api'
import { Markdown } from './Markdown'
import { Link } from './router'
import { Page, Pending } from './TopBar'

type Guide = {
	topic: string
	title: string
	description: string
	body: string
}

export function GuidesPage({ topic }: { topic?: string }) {
	const { data, error } = useData<{ guides: Guide[] }>('/guides')
	if (!data) return <Pending error={error} />

	if (!topic) {
		return (
			<Page crumbs={[{ label: 'Guides' }]}>
				<h1>Guides</h1>
				<p>How agents are told to use this knowledge base.</p>
				<ul className="list guides">
					{data.guides.map((guide) => (
						<li key={guide.topic}>
							<Link href={`/guides/${guide.topic}`}>{guide.title}</Link>
							<div className="muted">{guide.description}</div>
						</li>
					))}
				</ul>
			</Page>
		)
	}

	const guide = data.guides.find((g) => g.topic === topic)
	if (!guide) return <Pending error="No such guide." />
	return (
		<Page
			crumbs={[{ label: 'Guides', href: '/guides' }, { label: guide.title }]}
		>
			<Markdown text={guide.body} />
		</Page>
	)
}
