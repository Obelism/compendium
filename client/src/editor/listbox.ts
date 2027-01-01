import { ICONS, type IconName } from '../icons'

let ids = 0

export const listId = () => `cm-kb-list-${++ids}`

// Rows never take focus: it stays on the input that points at them
export function renderOptions(
	list: HTMLElement,
	rows: Node[][],
	selected: number,
	choose: (index: number) => void,
) {
	list.replaceChildren(
		...rows.map((content, i) => {
			const row = document.createElement('li')
			row.id = `${list.id}-${i}`
			row.className = 'cm-kb-option'
			row.setAttribute('role', 'option')
			row.append(...content)
			row.onpointerdown = (event) => event.preventDefault()
			row.onmousedown = (event) => event.preventDefault()
			row.onclick = () => choose(i)
			return row
		}),
	)
	select(list, selected)
}

export function select(list: HTMLElement, selected: number) {
	Array.from(list.children).forEach((row, i) =>
		row.setAttribute('aria-selected', String(i === selected)),
	)
	list.children[selected]?.scrollIntoView({ block: 'nearest' })
}

export const span = (className: string, content = '') => {
	const el = document.createElement('span')
	el.className = className
	el.textContent = content
	return el
}

export function icon(name: IconName) {
	const ns = 'http://www.w3.org/2000/svg'
	const svg = document.createElementNS(ns, 'svg')
	svg.setAttribute('viewBox', '0 0 20 20')
	svg.setAttribute('aria-hidden', 'true')
	svg.setAttribute('class', 'cm-kb-icon')
	const path = document.createElementNS(ns, 'path')
	path.setAttribute('d', ICONS[name])
	svg.append(path)
	return svg
}
