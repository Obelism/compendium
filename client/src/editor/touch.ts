// Where the toolbar above the keyboard shows
export const TOUCH = '(pointer: coarse) and (max-width: 899.98px)'

const TOOLBAR_HEIGHT = 52

export const toolbarSpace = () =>
	matchMedia(TOUCH).matches ? TOOLBAR_HEIGHT : 0
