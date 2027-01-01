import {
	useEffect,
	useId,
	useRef,
	useState,
	type KeyboardEvent,
	type ReactNode,
} from 'react'
import { Icon } from './icons'

export type MenuItem = {
	label: string
	onSelect: () => void
	disabled?: boolean
	danger?: boolean
	/** Set on every item of a pick-one menu */
	checked?: boolean
}

export function Menu({
	label,
	items,
	trigger = <Icon name="more" />,
	className = 'icon-button quiet',
	keepFocus,
}: {
	label: string
	items: MenuItem[]
	trigger?: ReactNode
	className?: string
	/** A pointer leaves focus where it was, as in an editor */
	keepFocus?: boolean
}) {
	const [open, setOpen] = useState(false)
	const root = useRef<HTMLDivElement>(null)
	const button = useRef<HTMLButtonElement>(null)
	const list = useRef<HTMLDivElement>(null)
	const last = useRef(false)
	const id = useId()

	const enabled = () => [
		...(list.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ??
			[]),
	]

	useEffect(() => {
		if (!open) return
		// Opened by keyboard, the trigger has focus
		if (!keepFocus || root.current?.contains(document.activeElement)) {
			enabled()
				.at(last.current ? -1 : 0)
				?.focus()
		}
		const outside = (event: Event) => {
			if (!root.current?.contains(event.target as Node)) setOpen(false)
		}
		// Where focus stayed outside, typing there closes it
		const types = keepFocus ? ['pointerdown', 'keydown'] : ['pointerdown']
		for (const type of types) addEventListener(type, outside)
		return () => {
			for (const type of types) removeEventListener(type, outside)
		}
	}, [open])

	const show = (atEnd = false) => {
		last.current = atEnd
		setOpen(true)
	}
	const close = () => {
		setOpen(false)
		if (!keepFocus || root.current?.contains(document.activeElement)) {
			button.current?.focus()
		}
	}

	const onKeyDown = (event: KeyboardEvent) => {
		if (!open) {
			if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
				event.preventDefault()
				show(event.key === 'ArrowUp')
			}
			return
		}
		const options = enabled()
		const at = options.indexOf(document.activeElement as HTMLElement)
		const next = {
			ArrowDown: (at + 1) % options.length,
			ArrowUp: (at - 1 + options.length) % options.length,
			Home: 0,
			End: options.length - 1,
		}[event.key]
		if (next !== undefined) {
			event.preventDefault()
			options[next]?.focus()
		} else if (event.key === 'Escape') {
			event.preventDefault()
			close()
		} else if (event.key === 'Tab') {
			setOpen(false)
		}
	}

	return (
		<div
			className="menu"
			ref={root}
			onKeyDown={onKeyDown}
			onPointerDown={keepFocus ? (event) => event.preventDefault() : undefined}
		>
			<button
				ref={button}
				type="button"
				className={className}
				aria-label={label}
				aria-haspopup="menu"
				aria-expanded={open}
				aria-controls={open ? id : undefined}
				onClick={() => (open ? setOpen(false) : show())}
			>
				{trigger}
			</button>
			{open && (
				<div
					ref={list}
					id={id}
					className="menu-list"
					role="menu"
					aria-label={label}
				>
					{items.map((item) => (
						<button
							key={item.label}
							type="button"
							role={item.checked === undefined ? 'menuitem' : 'menuitemradio'}
							aria-checked={item.checked}
							tabIndex={-1}
							disabled={item.disabled}
							className={item.danger ? 'quiet danger' : 'quiet'}
							onClick={() => {
								// A dialog opened by the item returns focus to the trigger
								close()
								item.onSelect()
							}}
						>
							{item.label}
							{item.checked && <Icon name="check" size={15} />}
						</button>
					))}
				</div>
			)}
		</div>
	)
}
