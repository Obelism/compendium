// iOS lays the keyboard over the page and slides the page up under it, so dvh
// and sticky elements miss what is visible
export function trackViewport() {
	const viewport = window.visualViewport
	if (!viewport) return
	const { style } = document.documentElement
	const fit = () => {
		if (viewport.scale > 1.01) {
			style.removeProperty('--viewport-height')
			style.removeProperty('--viewport-top')
			return
		}
		style.setProperty('--viewport-height', `${viewport.height}px`)
		style.setProperty('--viewport-top', `${viewport.offsetTop}px`)
	}
	fit()
	viewport.addEventListener('resize', fit)
	viewport.addEventListener('scroll', fit)
}
