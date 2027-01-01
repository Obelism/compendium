import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { MAX_TAG, MAX_TAGS } from '../../../src/service/limits'

const add = (tags: string[], typed: string[]) => {
	const next = [...tags]
	for (const tag of typed.map((t) => t.trim().slice(0, MAX_TAG))) {
		const known = next.some((t) => t.toLowerCase() === tag.toLowerCase())
		if (tag && !known && next.length < MAX_TAGS) next.push(tag)
	}
	return next
}

export function Tags({
	tags,
	readOnly,
	onChange,
}: {
	tags: string[]
	readOnly: boolean
	onChange: (tags: string[]) => void
}) {
	// null while the input is closed
	const [text, setText] = useState<string | null>(null)
	const button = useRef<HTMLButtonElement>(null)
	const refocus = useRef(false)
	const open = text !== null

	useEffect(() => {
		if (!open && refocus.current) button.current?.focus()
		refocus.current = false
	}, [open, tags])

	const commit = (typed: string[]) => {
		const next = add(tags, typed)
		if (next.length !== tags.length) onChange(next)
	}

	const onKeyDown = (event: KeyboardEvent) => {
		if (event.nativeEvent.isComposing) return
		if (event.key === 'Enter') {
			event.preventDefault()
			if (text?.trim()) {
				commit([text])
				setText('')
			} else {
				refocus.current = true
				setText(null)
			}
		} else if (event.key === 'Escape') {
			event.preventDefault()
			refocus.current = true
			setText(null)
		} else if (event.key === 'Backspace' && !text && tags.length) {
			event.preventDefault()
			onChange(tags.slice(0, -1))
		}
	}

	return (
		<ul className="document-tags" aria-label="Tags">
			{tags.map((tag) => (
				<li key={tag} className="chip">
					{tag}
					{!readOnly && (
						<button
							type="button"
							className="quiet"
							aria-label={`Remove tag ${tag}`}
							onClick={() => {
								refocus.current = true
								onChange(tags.filter((other) => other !== tag))
							}}
						>
							×
						</button>
					)}
				</li>
			))}
			{!readOnly && (
				<li>
					{open ? (
						<input
							autoFocus
							aria-label="New tag"
							maxLength={MAX_TAG}
							value={text}
							onChange={(event) => {
								const parts = event.target.value.split(',')
								const rest = parts.pop() ?? ''
								if (parts.length) commit(parts)
								setText(rest)
							}}
							onKeyDown={onKeyDown}
							onBlur={() => {
								commit([text])
								setText(null)
							}}
						/>
					) : (
						<button
							ref={button}
							type="button"
							className="quiet add-tag"
							onClick={() => setText('')}
						>
							Add a tag
						</button>
					)}
				</li>
			)}
		</ul>
	)
}
