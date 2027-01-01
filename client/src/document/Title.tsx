import { MAX_TITLE } from '../../../src/service/limits'

export function Title({
	autoFocus,
	value,
	readOnly,
	onChange,
	onEnter,
	onBlur,
}: {
	autoFocus?: boolean
	value: string
	readOnly: boolean
	onChange: (value: string) => void
	onEnter: () => void
	onBlur: () => void
}) {
	return (
		// The copy in ::after sizes the textarea to its text
		<div className="document-title" data-value={value}>
			<textarea
				autoFocus={autoFocus}
				aria-label="Title"
				placeholder="Untitled"
				rows={1}
				maxLength={MAX_TITLE}
				value={value}
				readOnly={readOnly}
				onChange={(event) =>
					onChange(event.target.value.replace(/\s*[\r\n]+\s*/g, ' '))
				}
				onKeyDown={(event) => {
					if (event.key !== 'Enter' || event.nativeEvent.isComposing) return
					event.preventDefault()
					onEnter()
				}}
				onBlur={onBlur}
			/>
		</div>
	)
}
