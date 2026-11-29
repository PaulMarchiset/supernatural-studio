// Barre d'outils flottante (en bas au centre de l'image) et ligne d'état.

import { useEffect } from 'react'

import { isTextEntry } from './events'
import { findLayer } from '../document/ops'
import { makeView } from '../lib/view'
import { Icon } from './icons'
import { ParamPanel } from './params/ParamPanel'
import { useProject, useRendererTick, useServices, useSession } from './services'

/** Outils, puis les options de l'outil actif quand il en a. */
export function ToolDock() {
  const { tools, session, store } = useServices()
  // Projet entier : certains outils dépendent de lui (placement du média sur un canevas fixe).
  const project = useProject((p) => p)
  const active = useSession((s) => s.activeToolId)
  const toolOpts = useSession((s) => s.toolOptions[active])
  const activeLayerId = useSession((s) => s.activeLayerId)
  const layer = useProject((p) => (activeLayerId ? findLayer(p.layers, activeLayerId) : undefined)) ?? null

  // Outil réservé à un autre type de calque : retour à la main (sinon il resterait actif mais invisible).
  useEffect(() => {
    const def = tools.get(active)
    if (def?.appliesTo && !def.appliesTo(layer, project)) session.update({ activeToolId: 'pan-zoom' })
  }, [tools, session, active, layer, project])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      if (isTextEntry()) return
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const t = tools.list().find((d) => d.shortcut && d.shortcut.toLowerCase() === e.key.toLowerCase())
      if (t && (!t.appliesTo || t.appliesTo(layer, store.get()))) session.update({ activeToolId: t.id })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tools, session, store, layer])

  const def = tools.get(active)
  const options = def?.options && Object.values(def.options).some((o) => !o.hidden) ? def.options : null

  return (
    <div className="tool-dock" onPointerDown={(e) => e.stopPropagation()}>
      <div className="dock-tools" role="toolbar" aria-label="Outils">
        {tools.list().map((t) => {
          // Les outils réservés à un type de calque n'apparaissent que pour lui.
          if (t.appliesTo && !t.appliesTo(layer, project)) return null
          return (
            <button
              key={t.id}
              className={`icon-btn${t.id === active ? ' on' : ''}`}
              title={`${t.name}${t.shortcut ? `  ${t.shortcut.toUpperCase()}` : ''}`}
              onClick={() => session.update({ activeToolId: t.id })}
            >
              <Icon name={t.icon} size={18} />
            </button>
          )
        })}
      </div>
      {options ? (
        <div className="dock-options">
          <ParamPanel inline schema={options} slots={{ ...tools.defaultOptions(active), ...toolOpts } as never} onChange={(k, v) => session.setToolOption(active, k, v)} />
        </div>
      ) : null}
      <ViewControls />
    </div>
  )
}

/** Zoom : ajuster à la fenêtre, et le niveau courant (clic = 100 %). */
function ViewControls() {
  const { session, renderer } = useServices()
  const view = useSession((s) => s.view)
  useRendererTick()
  const st = renderer.stats()
  if (!st.fullWidth) return null
  const el = document.querySelector('.viewer')
  const zoom = el
    ? makeView({ viewWidth: el.clientWidth, viewHeight: el.clientHeight, imageWidth: st.fullWidth, imageHeight: st.fullHeight, ...view }).zoom
    : view.zoom
  return (
    <div className="dock-view">
      <button className={`icon-btn${view.fit ? ' on' : ''}`} title="Ajuster à la fenêtre  Ctrl+0" onClick={() => session.setView({ fit: true })}>
        <Icon name="fit" size={18} />
      </button>
      <button className="dock-zoom" title="Taille réelle  Ctrl+1" onClick={() => session.setView({ zoom: 1, panX: 0, panY: 0, fit: false })}>
        {Math.round(zoom * 100)} %
      </button>
    </div>
  )
}

export function StatusLine() {
  const status = useSession((s) => s.status)
  const { session } = useServices()
  if (!status) return <div className="status" />
  return (
    <div className={`status ${status.kind}`} title={status.text}>
      {status.kind === 'busy' ? <span className="spinner" /> : null}
      <span className="status-text">{status.text}</span>
      {status.kind === 'error' ? (
        <button className="icon-btn small" onClick={() => session.setStatus(null)} title="Effacer">
          <Icon name="x" size={14} />
        </button>
      ) : null}
    </div>
  )
}
