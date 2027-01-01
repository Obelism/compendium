import { StrictMode, useSyncExternalStore } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './fonts.css'
import './tokens.css'
import './base.css'
import './shell.css'
import './pages.css'
import './collection.css'
import './document.css'
import './margin.css'
import './overview.css'
import { start, useLocal } from './local'
import { loadEditor } from './document/Body'
import { drafts, saves } from './document/saves'
import { startApp } from './pwa/app'
import { Starting } from './session'
import { trackViewport } from './viewport'

trackViewport()
// A reload loses only what the device does not hold
startApp({
	unsaved: () => saves.atRisk(),
	flush: () => drafts.flush(),
})

function Root() {
	const ready = useLocal((state) => !!state.copy)
	// Text not saved stays on screen, whatever became of the copy
	const holding = useSyncExternalStore(saves.subscribe, saves.unsaved)
	return ready || holding ? <App /> : <Starting />
}

// So that nothing moves once a page shows. Not for /new, which takes typing
// before the editor is there
const editorWait =
	location.pathname.startsWith('/d/') &&
	Promise.race([
		loadEditor().catch(() => {}),
		new Promise((resolve) => setTimeout(resolve, 1000)),
	])

// What is held locally is read first, so the first paint has the content
void Promise.all([start().then(drafts.restore), editorWait]).then(() =>
	createRoot(document.getElementById('root') as HTMLElement).render(
		<StrictMode>
			<Root />
		</StrictMode>,
	),
)
