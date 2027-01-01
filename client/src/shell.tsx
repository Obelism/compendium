import { createContext } from 'react'

export const Shell = createContext<{
	collapsed: boolean
	expand: () => void
	/** Opens an empty page in the current project, folder or collection */
	newPage: () => void
	newLabel: string
}>({
	collapsed: false,
	expand: () => {},
	newPage: () => {},
	newLabel: 'New page',
})
