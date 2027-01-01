export type Cell = { from: number; text: string }
type Align = 'left' | 'center' | 'right' | null
export type Table = { header: Cell[]; align: Align[]; rows: Cell[][] }

// GFM: every unescaped pipe splits, also inside code spans
export function splitRow(line: string, offset = 0): Cell[] {
	const parts: [number, number][] = []
	let start = 0
	for (let i = 0; i < line.length; i++) {
		if (line[i] === '\\') i++
		else if (line[i] === '|') {
			parts.push([start, i])
			start = i + 1
		}
	}
	parts.push([start, line.length])
	const blank = ([from, to]: [number, number]) => !line.slice(from, to).trim()
	if (parts.length > 1 && parts[0] && blank(parts[0])) parts.shift()
	const last = parts.at(-1)
	if (parts.length > 1 && last && blank(last)) parts.pop()
	return parts.map(([from, to]) => {
		const raw = line.slice(from, to)
		const text = raw.trim()
		const lead = text
			? raw.length - raw.trimStart().length
			: Math.min(1, raw.length)
		return { from: offset + from + lead, text }
	})
}

// Cell positions are offsets into `source`
export function parseTable(source: string): Table {
	let offset = 0
	const lines = source.split('\n').map((line) => {
		const cells = splitRow(line, offset)
		offset += line.length + 1
		return cells
	})
	const [header = [], delimiter = [], ...rows] = lines
	const align = header.map((_, i): Align => {
		const mark = delimiter[i]?.text ?? ''
		const left = mark.startsWith(':')
		if (mark.endsWith(':')) return left ? 'center' : 'right'
		return left ? 'left' : null
	})
	const end = (cells: Cell[]) => {
		const cell = cells.at(-1)
		return cell ? cell.from + cell.text.length : 0
	}
	return {
		header,
		align,
		rows: rows.map((cells) =>
			header.map((_, i) => cells[i] ?? { from: end(cells), text: '' }),
		),
	}
}
