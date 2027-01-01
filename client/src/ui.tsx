import {
	useEffect,
	useId,
	useRef,
	useState,
	type FormEvent,
	type ReactNode,
} from 'react'
import { message } from './api'

export function Dialog({
	title,
	onClose,
	children,
	wide,
}: {
	title: string
	onClose: () => void
	children: ReactNode
	wide?: boolean
}) {
	const ref = useRef<HTMLDialogElement>(null)
	const heading = useId()
	const pressed = useRef<EventTarget>(null)
	useEffect(() => {
		const dialog = ref.current
		const opener = document.activeElement as HTMLElement | null
		dialog?.showModal()
		dialog?.querySelector<HTMLElement>('[data-autofocus]')?.focus()
		return () => {
			dialog?.close()
			opener?.focus()
		}
	}, [])
	return (
		<dialog
			ref={ref}
			className={wide ? 'wide' : undefined}
			aria-labelledby={heading}
			onCancel={(event) => {
				event.preventDefault()
				onClose()
			}}
			onPointerDown={(event) => (pressed.current = event.target)}
			// Not a drag from inside that ends on the backdrop
			onClick={(event) =>
				event.target === ref.current &&
				pressed.current === ref.current &&
				onClose()
			}
		>
			<div className="dialog-body">
				<header className="row spread">
					<h2 id={heading}>{title}</h2>
					<button type="button" className="quiet" onClick={onClose}>
						Close
					</button>
				</header>
				{children}
			</div>
		</dialog>
	)
}

export function FormDialog({
	title,
	submit,
	onSubmit,
	onClose,
	children,
	wide,
}: {
	title: string
	submit: string
	onSubmit: () => Promise<unknown>
	onClose: () => void
	children: ReactNode
	wide?: boolean
}) {
	const [error, setError] = useState('')
	const [busy, setBusy] = useState(false)
	const handle = async (event: FormEvent) => {
		event.preventDefault()
		setBusy(true)
		setError('')
		try {
			await onSubmit()
			onClose()
		} catch (thrown) {
			setError(message(thrown))
			setBusy(false)
		}
	}
	return (
		<Dialog title={title} onClose={onClose} wide={wide}>
			<form onSubmit={handle}>
				{children}
				{error && <Notice tone="error">{error}</Notice>}
				<div className="row end">
					<button type="submit" className="primary" disabled={busy}>
						{submit}
					</button>
				</div>
			</form>
		</Dialog>
	)
}

export function Field({
	label,
	children,
}: {
	label: string
	children: ReactNode
}) {
	return (
		<label className="field">
			<span>{label}</span>
			{children}
		</label>
	)
}

export function Notice({
	tone,
	children,
}: {
	tone?: 'error' | 'warn'
	children: ReactNode
}) {
	return (
		<div className={`notice ${tone ?? ''}`} role="alert">
			{children}
		</div>
	)
}

export function Loading({ error }: { error?: string }) {
	return error ? (
		<Notice tone="error">{error}</Notice>
	) : (
		<p className="muted">Loading…</p>
	)
}

export const when = (iso: string) =>
	new Date(iso).toLocaleString(undefined, {
		dateStyle: 'medium',
		timeStyle: 'short',
	})
