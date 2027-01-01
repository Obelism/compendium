// Demo data through the HTTP API: `npm run seed [-- http://localhost:8421]`
const base = new URL(process.argv[2] ?? 'http://localhost:8421').origin

async function api(path, body) {
	const res = await fetch(`${base}/api${path}`, {
		method: 'POST',
		headers: { Origin: base, 'Content-Type': 'application/json' },
		body: JSON.stringify(body),
	})
	const data = await res.json()
	if (!res.ok) throw new Error(`${path}: ${data.message}`)
	return data
}

const project = 'demo-shop'
await api('/projects', {
	name: 'Demo Shop',
	slug: project,
	description: 'A made-up web shop, to try things out.',
})

await api(`/projects/${project}/folders`, { path: 'Architecture/Data' })

const storage = await api('/documents', {
	project,
	folder: 'Architecture/Data',
	title: 'Order storage',
	tags: ['orders', 'database'],
	body: `# Order storage

Orders live in one relational database.

- Every order has a **status** history
- Totals are stored in cents

| Table | Holds |
| --- | --- |
| orders | one row per order |
| order_lines | products per order |

\`\`\`sql
SELECT * FROM orders WHERE status = 'paid';
\`\`\`
`,
})

await api('/documents', {
	project,
	folder: 'Strategy',
	title: 'Goals for the first year',
	tags: ['roadmap'],
	body: `1. Launch the shop\n2. Reach repeat customers\n\nSee [Order storage](/d/${storage.id}).`,
})

await api('/documents', {
	project,
	folder: 'Design',
	title: 'Checkout principles',
	body: 'One page, no account needed, **clear totals** before paying.',
})

for (const [title, Status, Area, date] of [
	['Use one relational database', 'Accepted', 'Architecture', '2026-09-03'],
	['Guest checkout only', 'Proposed', 'Design', '2026-10-12'],
	['Sell in one country first', 'Accepted', 'Strategy', '2026-08-20'],
]) {
	await api('/documents', {
		project,
		collection: 'Decisions',
		title,
		body: 'Context and reasoning go here.',
		properties: { Status, Area, Date: date, Related: [storage.id] },
	})
}

await api('/documents', {
	project,
	collection: 'Resources',
	title: 'Shop repository',
	properties: {
		Type: 'Repository',
		URL: 'https://example.com/demo-shop',
		Area: 'Architecture',
	},
})

await api('/documents', {
	project: 'shared',
	title: 'How we write decisions',
	body: 'State the context, the decision and what follows from it.',
})

await api('/projects', {
	name: 'Shop App',
	slug: 'demo-shop-app',
	parent: project,
	description: 'The made-up mobile app of the shop.',
})

await api('/documents', {
	project: 'demo-shop-app',
	folder: 'Architecture',
	title: 'Offline cart',
	body: 'The app keeps the cart on the phone until there is a connection.',
})

console.log(`Seeded ${base}/p/${project}`)
