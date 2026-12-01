import { useEffect, useSyncExternalStore } from 'react'

import { isTextEntry } from './events'
import { ToolDock } from './Chrome'
import { ErrorBoundary } from './ErrorBoundary'
import { Inspector } from './Inspector'
import { AppDialog } from './AppDialog'
import { LayerList } from './LayerList'
import { MissingMediaDialog } from './MissingMediaDialog'
import { NativeMenuGuard } from './NativeMenuGuard'
import { RecoveryDialog } from './RecoveryDialog'
import { ServicesContext, useServices, type Services, type WorkspaceApi } from './services'
import { usePersistedNumber } from './persist'
import { Splitter } from './Splitter'
import { Timeline } from './Timeline'
import { TabBar, TitleBar } from './TitleBar'
import { Viewer } from './Viewer'
import '@fontsource-variable/inter-tight'
import '@fontsource-variable/jetbrains-mono'
import './styles.css'

function Shortcuts() {
  const { store, actions, playback } = useServices()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Touche déjà utilisée par l'outil actif (le viewer écoute en capture).
      if (e.defaultPrevented) return
      const typing = isTextEntry()
      const mod = e.ctrlKey || e.metaKey
      if (mod && e.key.toLowerCase() === 'z' && !typing) {
        e.preventDefault()
        if (e.shiftKey) store.redo()
        else store.undo()
      } else if (mod && e.key.toLowerCase() === 'y' && !typing) {
        e.preventDefault()
        store.redo()
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault()
        void actions.saveProject(e.shiftKey)
      } else if (mod && e.key.toLowerCase() === 'o') {
        e.preventDefault()
        void (e.shiftKey ? actions.openProject() : actions.openMedia())
      } else if (!typing && e.code === 'Space' && !mod) {
        e.preventDefault()
        // Sinon le bouton (ou curseur) qui a le focus serait aussi activé au relâché.
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
        playback.toggle()
      } else if (!typing && e.key === 'ArrowLeft') playback.step(e.shiftKey ? -10 : -1)
      else if (!typing && e.key === 'ArrowRight') playback.step(e.shiftKey ? 10 : 1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [store, actions, playback])
  return null
}

const LEFT = { initial: 260, min: 200, max: 420 }
const RIGHT = { initial: 320, min: 260, max: 520 }

/** Suit les onglets et monte l'interface de l'onglet actif (remontée à chaque changement d'onglet). */
export function App({ workspace }: { workspace: WorkspaceApi }) {
  useSyncExternalStore(workspace.subscribe, workspace.version)
  const services = workspace.activeServices()
  const recovery = workspace.recoveryItems()
  const dialog = workspace.dialog()
  return (
    <>
      <TabView key={workspace.activeId()} services={services} />
      {recovery.length ? <RecoveryDialog workspace={workspace} items={recovery} /> : null}
      {dialog ? <AppDialog key={dialog.id} request={dialog} onAnswer={workspace.answerDialog} /> : null}
    </>
  )
}

function TabView({ services }: { services: Services }) {
  const [left, setLeft] = usePersistedNumber('ss.layout.left', LEFT.initial)
  const [right, setRight] = usePersistedNumber('ss.layout.right', RIGHT.initial)
  return (
    <ServicesContext.Provider value={services}>
      <Shortcuts />
      <div className="app">
        <TitleBar />
        <TabBar />
        <div className="main" style={{ gridTemplateColumns: `${left}px minmax(0, 1fr) ${right}px` }}>
          <aside className="panel left">
            <ErrorBoundary name="Calques">
              <LayerList />
            </ErrorBoundary>
            <Splitter edge="right" width={left} onChange={setLeft} {...LEFT} />
          </aside>
          {/* L'image sur toute la hauteur, les outils flottent en bas au centre. */}
          <div className="center">
            <ErrorBoundary name="Image">
              <Viewer />
            </ErrorBoundary>
            <ToolDock />
          </div>
          <aside className="panel right">
            <Splitter edge="left" width={right} onChange={setRight} {...RIGHT} />
            <ErrorBoundary name="Réglages">
              <Inspector />
            </ErrorBoundary>
          </aside>
        </div>
        <ErrorBoundary name="Timeline">
          <Timeline />
        </ErrorBoundary>
      </div>
      <MissingMediaDialog />
      <NativeMenuGuard />
    </ServicesContext.Provider>
  )
}
