// Lasso → masque vectoriel « polygon » du calque actif ou nouvelle région.
// Glisser = main levée ; clics = polygone (clic sur le 1er sommet, double-clic
// ou Entrée = fermer ; Retour arrière = dernier sommet ; Échap = annuler) ;
// on peut mêler clics et glisser. Ctrl au premier point = nouvelle région.
// Poignées carrées sur les sommets des polygones courts = déplacer un sommet.
// En mode Remplacer : glisser à l'intérieur du masque = le déplacer (Maj =
// axe) ; flèches = décaler de 1 px (Maj : 10).

import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext } from '../contract'
import { appendIfFar, closesAt, dist, editablePolygons, lassoToPolygon, movePolygonPoint } from './lasso'
import { MaskMove } from '../_kit/move'
import { activeMask, drawActiveMask, drawAnts, drawHandle, HANDLE, MaskOutline, screenToUv, startAnts, uvToScreen } from '../_kit/overlay'
import type { SelectMode } from '../_kit/raster'
import { applyShape, MODE_OPTIONS, resolveTarget, wantsNewRegion, type Target } from '../_kit/region'

const CLOSE_RADIUS = 8
const DOUBLE_CLICK_MS = 300

function hitVertex(ctx: ToolContext, screen: Vec2): { maskId: string; shape: number; point: number } | null {
  const m = activeMask(ctx)
  if (!m || m.kind !== 'vector') return null
  for (const { index, points } of editablePolygons(m.shapes)) {
    const i = points.findIndex((p) => {
      const [x, y] = uvToScreen(ctx, p)
      return Math.max(Math.abs(x - screen[0]), Math.abs(y - screen[1])) <= HANDLE
    })
    if (i >= 0) return { maskId: m.id, shape: index, point: i }
  }
  return null
}

export default defineTool({
  id: 'select-lasso',
  name: 'Lasso',
  icon: 'lasso',
  shortcut: 'l',
  cursor: 'crosshair',
  order: 11,
  options: {
    mode: { type: 'enum', label: 'Mode', default: 'replace', options: MODE_OPTIONS },
    feather: { type: 'number', label: 'Contour', default: 0, min: 0, max: 400, step: 1, unit: 'px' },
    newRegion: { type: 'bool', label: 'Nouvelle région', default: false },
  },
  create(ctx) {
    /** Tracé en cours, pixels image. */
    let pts: Vec2[] = []
    let drawing = false
    let pressed = false
    /** Le bouton enfoncé a commencé le tracé (glisser = main levée). */
    let fresh = false
    let dragged = false
    let force = false
    let downScreen: Vec2 = [0, 0]
    let lastClick = { t: 0, s: [0, 0] as Vec2 }
    let hover: Vec2 | null = null
    let vertex: { maskId: string; shape: number; point: number } | null = null
    const outline = new MaskOutline()
    const mover = new MaskMove(ctx)
    const ants = startAnts(ctx)
    /** Déplacer par glisser : mode Remplacer seulement (Ajouter / Soustraire partent de l'intérieur). */
    const canMove = (e: { ctrlKey: boolean; metaKey: boolean }) => opts().mode === 'replace' && !e.ctrlKey && !e.metaKey
    const opts = () => {
      const o = ctx.options()
      return { mode: String(o.mode ?? 'replace') as SelectMode, feather: Number(o.feather ?? 0), newRegion: !!o.newRegion }
    }
    const screenPts = () => {
      const v = ctx.view()
      return pts.map(([x, y]) => v.imageToScreen(x, y))
    }

    const reset = () => {
      pts = []
      drawing = pressed = fresh = dragged = force = false
      ctx.requestOverlay()
    }

    const finish = () => {
      const [iw, ih] = ctx.imageSize()
      const poly = lassoToPolygon(pts, iw, ih, 0.75 / ctx.view().zoom)
      const f = force
      reset()
      if (!poly) return
      const { mode, feather, newRegion } = opts()
      const active = ctx.activeLayer()
      let made: Target | null = null
      ctx.document.apply('Sélection lasso', (p) => {
        const t = resolveTarget(p, active?.id ?? null, wantsNewRegion(active, newRegion, f))
        made = t
        return applyShape(t, { type: 'polygon', points: poly }, mode, feather, iw, ih)
      })
      const t = made as Target | null
      if (t?.region) ctx.session.setActiveLayer(t.layerId)
    }

    const endVertex = () => {
      if (vertex) ctx.document.commit()
      vertex = null
    }

    return {
      onPointerDown(e) {
        if (e.button !== 0 || !ctx.imageSize()[0]) return
        if (!drawing) {
          const h = hitVertex(ctx, e.screen)
          if (h) {
            ctx.document.begin('Modifier la sélection')
            vertex = h
            return
          }
          if (canMove(e) && mover.start(e)) return
          drawing = true
          pts = [e.image]
          fresh = true
          force = e.ctrlKey || e.metaKey
        } else {
          const now = performance.now()
          if (now - lastClick.t < DOUBLE_CLICK_MS && dist(lastClick.s, e.screen) < 5) return finish()
          if (closesAt(screenPts(), e.screen, CLOSE_RADIUS)) return finish()
          pts.push(e.image)
          fresh = false
        }
        pressed = true
        dragged = false
        downScreen = e.screen
        ctx.requestOverlay()
      },
      onPointerMove(e) {
        hover = e.screen
        if (mover.active) return mover.move(e)
        if (vertex) {
          const { maskId, shape, point } = vertex
          const uv = screenToUv(ctx, e.screen)
          ctx.document.apply('Modifier la sélection', (p) => movePolygonPoint(p, maskId, shape, point, uv))
          return
        }
        if (drawing && pressed) {
          appendIfFar(pts, e.image, 2 / ctx.view().zoom)
          if (dist(downScreen, e.screen) > 4) dragged = true
        }
        if (!drawing) ctx.setCursor(hitVertex(ctx, e.screen) || (canMove(e) && mover.hit(e.uv)) ? 'move' : 'crosshair')
        ctx.requestOverlay()
      },
      onPointerUp(e) {
        if (mover.active) {
          // Appui sans glisser dans le masque : premier sommet d'un polygone, comme ailleurs.
          if (mover.end() === 'click') {
            drawing = true
            pts = [e.image]
            fresh = pressed = dragged = force = false
            lastClick = { t: performance.now(), s: e.screen }
          }
          ctx.setCursor('crosshair')
          ctx.requestOverlay()
          return
        }
        if (vertex) return endVertex()
        if (!drawing) return
        pressed = false
        if (fresh && dragged) return finish()
        lastClick = { t: performance.now(), s: e.screen }
        ctx.requestOverlay()
      },
      onPointerLeave() {
        hover = null
        ctx.requestOverlay()
      },
      onPointerCancel() {
        mover.cancel()
        if (vertex) ctx.document.cancel()
        vertex = null
        reset()
      },
      onKeyDown(e) {
        if (vertex && e.key === 'Escape') {
          ctx.document.cancel()
          vertex = null
          return true
        }
        if (mover.active && e.key === 'Escape') {
          mover.cancel()
          return true
        }
        if (!drawing) return !vertex && mover.nudge(e)
        if (e.key === 'Enter') finish()
        else if (e.key === 'Escape') reset()
        else if (e.key === 'Backspace') {
          // Retire le dernier sommet (consommée : ne supprime pas le calque).
          pts.pop()
          if (pts.length === 0) reset()
        } else return false
        ctx.requestOverlay()
        return true
      },
      drawOverlay(g) {
        const phase = ants.phase()
        if (mover.active) return mover.draw(g, phase)
        if (!(drawing && opts().mode === 'replace')) drawActiveMask(g, ctx, outline, phase)
        if (drawing) {
          const sp = screenPts()
          drawAnts(g, [!pressed && hover ? [...sp, hover] : sp], phase, false)
          if (sp.length && !(fresh && pressed)) drawHandle(g, sp[0], !!hover && closesAt(sp, hover, CLOSE_RADIUS))
          return
        }
        const m = activeMask(ctx)
        if (m?.kind !== 'vector') return
        const hot = vertex ?? (hover ? hitVertex(ctx, hover) : null)
        for (const { index, points } of editablePolygons(m.shapes))
          points.forEach((p, i) => drawHandle(g, uvToScreen(ctx, p), hot?.shape === index && hot.point === i))
      },
      dispose() {
        ants.stop()
        mover.end()
        endVertex()
      },
    }
  },
})
