// Viewer : canvas WebGL (confié au renderer) + surcouche 2D des outils.
// Route les événements pointeur / molette / clavier vers l'outil actif.

import { useEffect, useMemo, useRef, useState } from 'react'

import { isTextEntry } from './events'
import { canvasLabel } from '../document/canvas'
import { hasMedia } from '../document/media'
import { findLayer } from '../document/ops'
import { makeView } from '../lib/view'
import type { ToolContext, ToolInstance, ToolPointerEvent } from '../tools/contract'
import { CanvasDialog } from './CanvasDialog'
import { useProject, useRendererTick, useServices, useSession } from './services'

export function Viewer() {
  const services = useServices()
  const { renderer, store, session, tools } = services
  const glRef = useRef<HTMLCanvasElement>(null)
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const activeToolId = useSession((s) => s.activeToolId)
  const instanceRef = useRef<ToolInstance | null>(null)
  const panZoomRef = useRef<ToolInstance | null>(null)
  const spaceRef = useRef(false)

  useEffect(() => {
    if (glRef.current) renderer.attach(glRef.current)
    return () => renderer.detach()
  }, [renderer])

  const drawOverlay = () => {
    const c = overlayRef.current
    if (!c) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(c.clientWidth * dpr)
    const h = Math.round(c.clientHeight * dpr)
    if (c.width !== w || c.height !== h) {
      c.width = w
      c.height = h
    }
    const g = c.getContext('2d')!
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.clearRect(0, 0, w, h)
    g.setTransform(dpr, 0, 0, dpr, 0, 0)
    instanceRef.current?.drawOverlay?.(g)
  }

  const ctxFor = useMemo(
    () =>
      (toolId: string): ToolContext => {
        const wrap = () => wrapRef.current
        const imageSize = (): [number, number] => {
          const r = renderer.stats()
          return [r.fullWidth, r.fullHeight]
        }
        const mediaSize = (layerId?: string): [number, number] => {
          const r = renderer.stats()
          return layerId ? (r.mediaSizes[layerId] ?? [0, 0]) : [r.mediaWidth, r.mediaHeight]
        }
        const viewportSize = (): [number, number] => [wrap()?.clientWidth ?? 1, wrap()?.clientHeight ?? 1]
        return {
          document: {
            get: store.get,
            apply: (label, fn, opts) => store.apply(label, fn, opts),
            begin: (label) => store.begin(label),
            commit: () => store.commit(),
            cancel: () => store.cancel(),
          },
          session: {
            get: session.get,
            setView: (v) => session.setView(v),
            setActiveLayer: (id) => session.update({ activeLayerId: id }),
          },
          view: () => {
            const [vw, vh] = viewportSize()
            const [iw, ih] = imageSize()
            return makeView({ viewWidth: vw, viewHeight: vh, imageWidth: iw, imageHeight: ih, ...session.get().view })
          },
          viewportSize,
          imageSize,
          mediaSize,
          activeLayer: () => {
            const id = session.get().activeLayerId
            return id ? (findLayer(store.get().layers, id) ?? null) : null
          },
          options: () => ({ ...tools.defaultOptions(toolId), ...session.get().toolOptions[toolId] }),
          setOption: (key, value) => session.setToolOption(toolId, key, value),
          requestOverlay: () => drawOverlay(),
          setCursor: (c) => {
            if (wrap()) wrap()!.style.cursor = c
          },
        }
      },
    [renderer, store, session, tools],
  )

  // Instancie l'outil actif (et garde pan/zoom pour la molette et Espace).
  useEffect(() => {
    const def = tools.get(activeToolId) ?? tools.get('pan-zoom')
    if (!def) return
    const inst = def.create(ctxFor(def.id))
    instanceRef.current = inst
    if (wrapRef.current) wrapRef.current.style.cursor = def.cursor ?? 'default'
    const pz = tools.get('pan-zoom')
    panZoomRef.current = pz && pz.id !== def.id ? pz.create(ctxFor(pz.id)) : inst
    drawOverlay()
    return () => {
      inst.dispose?.()
      if (panZoomRef.current !== inst) panZoomRef.current?.dispose?.()
      instanceRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeToolId, tools, ctxFor])

  // Redessine la surcouche quand la vue ou le document changent.
  useEffect(() => {
    const a = session.subscribe(() => drawOverlay())
    const b = store.subscribe(() => drawOverlay())
    return () => (a(), b())
  })

  const toEvent = (e: React.PointerEvent | React.WheelEvent | PointerEvent): ToolPointerEvent => {
    const rect = wrapRef.current!.getBoundingClientRect()
    const sx = e.clientX - rect.left
    const sy = e.clientY - rect.top
    const ctx = ctxFor(activeToolId)
    const [ix, iy] = ctx.view().screenToImage(sx, sy)
    const [iw, ih] = ctx.imageSize()
    const pe = e as PointerEvent
    return {
      screen: [sx, sy],
      image: [ix, iy],
      uv: [ix / Math.max(1, iw), iy / Math.max(1, ih)],
      button: pe.button ?? 0,
      buttons: pe.buttons ?? 0,
      pressure: pe.pressure ?? 0.5,
      pointerType: pe.pointerType ?? 'mouse',
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      ctrlKey: e.ctrlKey,
      metaKey: e.metaKey,
    }
  }

  /** Clic molette ou Espace maintenu → pan/zoom temporaire. */
  const target = (e: { button: number }) => (e.button === 1 || spaceRef.current ? panZoomRef.current : instanceRef.current)
  const dragTool = useRef<ToolInstance | null>(null)

  useEffect(() => {
    const isTyping = () => isTextEntry()
    const down = (e: KeyboardEvent) => {
      if (isTyping()) return
      if (e.code === 'Space' && !e.repeat) spaceRef.current = true
      if (instanceRef.current?.onKeyDown?.(e)) e.preventDefault()
      else if (panZoomRef.current !== instanceRef.current && panZoomRef.current?.onKeyDown?.(e)) e.preventDefault()
    }
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceRef.current = false
      instanceRef.current?.onKeyUp?.(e)
    }
    // Capture : l'outil voit la touche avant les raccourcis globaux.
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    return () => (window.removeEventListener('keydown', down, true), window.removeEventListener('keyup', up, true))
  }, [])

  // Molette non passive (preventDefault).
  useEffect(() => {
    const el = wrapRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      const ev = { ...toEvent(e as unknown as PointerEvent), deltaX: e.deltaX, deltaY: e.deltaY }
      if (!instanceRef.current?.onWheel?.(ev)) panZoomRef.current?.onWheel?.(ev)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  return (
    <div
      className="viewer"
      ref={wrapRef}
      onPointerDown={(e) => {
        ;(e.target as Element).setPointerCapture(e.pointerId)
        dragTool.current = target(e) ?? null
        dragTool.current?.onPointerDown?.(toEvent(e))
      }}
      onPointerMove={(e) => (dragTool.current ?? instanceRef.current)?.onPointerMove?.(toEvent(e))}
      onPointerUp={(e) => {
        dragTool.current?.onPointerUp?.(toEvent(e))
        dragTool.current = null
      }}
      onPointerCancel={() => {
        dragTool.current?.onPointerCancel?.()
        dragTool.current = null
      }}
      onPointerLeave={() => instanceRef.current?.onPointerLeave?.()}
      onContextMenu={(e) => e.preventDefault()}
    >
      <canvas ref={glRef} className="gl" />
      <canvas ref={overlayRef} className="overlay" />
      <Readouts />
      <Welcome />
    </div>
  )
}

/** Lectures discrètes dans les coins : taille d'aperçu, temps de rendu, zoom, chargement. */
/** Seulement l'état de chargement / d'erreur (le zoom est dans la barre d'outils). */
function Readouts() {
  const { renderer } = useServices()
  const hasSource = useProject(hasMedia)
  const status = useSession((s) => s.status)
  useRendererTick()
  if (!hasSource) return null
  const st = renderer.stats()
  const loading = status?.kind === 'busy' || (st.width === 0 && status?.kind !== 'error')
  return (
    <>
      {loading ? (
        <div className="loading">
          <span className="spinner" />
          <span>{status?.kind === 'busy' ? status.text : 'Chargement…'}</span>
        </div>
      ) : null}
      {status?.kind === 'error' && st.width === 0 ? <div className="loading error">{status.text}</div> : null}
    </>
  )
}

/** Formes dessinées dans le carré Créer (rapports des préréglages). */
const CREATE_SHAPES: [w: number, h: number][] = [
  [1, 1],
  [4, 5],
  [9, 16],
  [16, 9],
]

/**
 * Accueil : deux carrés distincts. Ouvrir : un média (le projet prend sa
 * taille) ou un projet. Créer : la fenêtre Nouveau projet (format, durée,
 * remplissage), puis on y place un média. Canevas vide : la zone a la forme
 * du format.
 */
function Welcome() {
  const { actions } = useServices()
  const hasSource = useProject(hasMedia)
  const canvas = useProject((p) => p.canvas)
  const [dialog, setDialog] = useState(false)
  if (hasSource) return null
  if (canvas) {
    return (
      <div className="welcome" onPointerDown={(e) => e.stopPropagation()}>
        <button
          className="dropzone canvas"
          style={{ aspectRatio: `${canvas.width} / ${canvas.height}`, width: `min(100%, calc(64vh * ${canvas.width / canvas.height}))` }}
          onClick={() => void actions.placeMedia()}
        >
          <span className="dz-title">Placer</span>
          <span className="dz-formats">{canvasLabel(canvas)}</span>
        </button>
      </div>
    )
  }
  return (
    <div className="welcome" onPointerDown={(e) => e.stopPropagation()}>
      <div className="welcome-pair">
        <button className="dropzone" onClick={() => void actions.openMedia()}>
          <span className="dz-title">Ouvrir</span>
          <span className="dz-formats">ARW · DNG · JPG · PNG · TIFF · MP4 · MOV · PMX</span>
        </button>
        <button className="dropzone create" onClick={() => setDialog(true)}>
          <span className="dz-title">Créer</span>
          <span className="create-shapes" aria-hidden>
            {CREATE_SHAPES.map(([w, h]) => (
              <span key={`${w}:${h}`} style={{ height: `${(h / Math.max(w, h)) * 100}%`, aspectRatio: `${w} / ${h}` }} />
            ))}
          </span>
          <span className="dz-formats">1:1 · 4:5 · 9:16 · 16:9 · LIBRE</span>
        </button>
      </div>
      {dialog ? <CanvasDialog mode="new" onClose={() => setDialog(false)} /> : null}
    </div>
  )
}
