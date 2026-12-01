// Poignées des systèmes d'anneaux de l'effet « Anneaux » (shape-rotate).
// Clic dans le vide = ajouter un centre, glisser une poignée = déplacer,
// Alt+clic ou Suppr (centre sélectionné) = supprimer, molette sur une poignée
// = rayon de ce système, Maj+molette = nombre d'anneaux. Centres animés (◆ du
// panneau) : déplacer écrit l'image-clé au temps courant ; ajouter / supprimer
// agit sur toutes les images-clés. Un geste = une annulation.

import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'
import {
  addCentre,
  adjustSystem,
  DEFAULT_SYSTEM,
  editAllCentres,
  hitCentre,
  MAX_CENTRES,
  isShapeRotate,
  moveCentre,
  readCentres,
  readNumber,
  readSystems,
  removeAt,
  writeCentres,
  writeSystems,
} from './centres'

const HANDLE = 10
const HIT = 9

function frameTime(ctx: ToolContext): number {
  const fps = ctx.document.get().timeline.fps || 30
  return Math.round(ctx.session.get().time * fps) / fps
}

export default defineTool({
  id: 'shape-centres',
  name: 'Centres',
  icon: 'crosshair',
  shortcut: 'c',
  cursor: 'crosshair',
  order: 45,
  appliesTo: (layer) => isShapeRotate(layer),
  create(ctx) {
    let drag: { layerId: string; index: number; dx: number; dy: number; changed: boolean } | null = null
    let hover = -1
    let selected = -1

    const layer = () => {
      const l = ctx.activeLayer()
      return isShapeRotate(l) ? l : null
    }
    const centres = () => readCentres(layer(), ctx.session.get().time)
    const toScreen = (pts: Vec2[]): [number, number][] => {
      const v = ctx.view()
      const [w, h] = ctx.imageSize()
      return pts.map(([u, t]) => v.imageToScreen(u * w, t * h))
    }
    const hit = (e: ToolPointerEvent) => hitCentre(toScreen(centres()), e.screen, HIT)
    const moveTo = (layerId: string, pts: Vec2[]) => {
      const time = frameTime(ctx)
      ctx.document.apply('Centres', (p) => writeCentres(p, layerId, pts, time))
    }
    /** Supprime le centre `index` de toutes les images-clés, avec ses réglages. */
    const remove = (index: number) => {
      const l = layer()
      if (!l) return
      const systems = removeAt(readSystems(l, centres().length), index)
      ctx.document.apply('Supprimer un centre', (p) => writeSystems(editAllCentres(p, l.id, (pts) => removeAt(pts, index)), l.id, systems))
      selected = hover = -1
      ctx.requestOverlay()
    }

    return {
      onPointerDown(e) {
        const l = layer()
        if (!l || e.button !== 0) return
        const pts = centres()
        let index = hit(e)
        if (index >= 0 && e.altKey) return remove(index)
        let changed = false
        if (index < 0) {
          if (pts.length >= MAX_CENTRES) return
          ctx.document.begin('Ajouter un centre')
          // Ajouté à chaque image-clé (même position) : l'interpolation reste possible.
          const uv: Vec2 = [e.uv[0], e.uv[1]]
          const systems = [...readSystems(l, pts.length), { ...DEFAULT_SYSTEM }]
          ctx.document.apply('Centres', (p) => writeSystems(editAllCentres(p, l.id, (q) => addCentre(q, uv)), l.id, systems))
          index = pts.length
          changed = true
        } else {
          ctx.document.begin('Déplacer un centre')
        }
        const [u, v] = centres()[index] ?? [e.uv[0], e.uv[1]]
        drag = { layerId: l.id, index, dx: u - e.uv[0], dy: v - e.uv[1], changed }
        selected = hover = index
        ctx.setCursor('move')
        ctx.requestOverlay()
      },
      onPointerMove(e) {
        if (!drag) {
          const h = layer() ? hit(e) : -1
          if (h !== hover) {
            hover = h
            ctx.setCursor(h >= 0 ? 'move' : 'crosshair')
            ctx.requestOverlay()
          }
          return
        }
        const pts = centres()
        if (drag.index >= pts.length) return
        moveTo(drag.layerId, moveCentre(pts, drag.index, [e.uv[0] + drag.dx, e.uv[1] + drag.dy]))
        drag.changed = true
      },
      onPointerUp() {
        if (!drag) return
        if (drag.changed) ctx.document.commit()
        else ctx.document.cancel()
        drag = null
        ctx.setCursor(hover >= 0 ? 'move' : 'crosshair')
        ctx.requestOverlay()
      },
      onWheel(e) {
        const l = layer()
        if (!l || drag) return false
        const index = hit(e)
        if (index < 0) return false
        const pts = centres()
        const systems = readSystems(l, pts.length)
        systems[index] = e.shiftKey
          ? adjustSystem(systems[index], 1, -Math.sign(e.deltaY || e.deltaX))
          : adjustSystem(systems[index], Math.exp(-e.deltaY * 0.0015), 0)
        ctx.document.apply(e.shiftKey ? 'Anneaux' : 'Rayon', (p) => writeSystems(p, l.id, systems), {
          coalesce: `shape-centres:${l.id}:${index}:${e.shiftKey ? 'n' : 'r'}`,
        })
        selected = hover = index
        ctx.requestOverlay()
        return true
      },
      onPointerLeave() {
        if (drag || hover < 0) return
        hover = -1
        ctx.requestOverlay()
      },
      onPointerCancel() {
        if (drag) ctx.document.cancel()
        drag = null
        ctx.setCursor('crosshair')
        ctx.requestOverlay()
      },
      onKeyDown(e) {
        const mod = e.ctrlKey || e.metaKey || e.altKey
        if (!mod && (e.key === 'Delete' || e.key === 'Backspace') && selected >= 0 && !drag && selected < centres().length) {
          remove(selected)
          return true
        }
        if (e.key === 'Escape' && selected >= 0) {
          selected = -1
          ctx.requestOverlay()
          return true
        }
        return false
      },
      drawOverlay(g) {
        const l = layer()
        if (!l) return
        const time = ctx.session.get().time
        const pts = centres()
        const screen = toScreen(pts)
        const systems = readSystems(l, pts.length)
        const rayon = readNumber(l, 'rayon', time, 600)
        const zoom = ctx.view().zoom
        const s = HANDLE
        screen.forEach(([x, y], i) => {
          const on = i === hover || i === selected || drag?.index === i
          if (on) {
            // Contour extérieur du système : trait noir sous trait blanc.
            const r = rayon * systems[i].r * zoom
            for (const [color, width] of [
              ['#000', 3],
              ['#fff', 1],
            ] as const) {
              g.beginPath()
              g.arc(x, y, r, 0, Math.PI * 2)
              g.strokeStyle = color
              g.lineWidth = width
              g.stroke()
            }
          }
          const px = Math.round(x - s / 2) + 0.5
          const py = Math.round(y - s / 2) + 0.5
          g.lineWidth = 1
          g.fillStyle = on ? '#fff' : '#000'
          g.strokeStyle = on ? '#000' : '#fff'
          g.fillRect(px, py, s, s)
          g.strokeRect(px, py, s, s)
          g.beginPath()
          g.moveTo(Math.round(x) + 0.5, py + 3)
          g.lineTo(Math.round(x) + 0.5, py + s - 3)
          g.moveTo(px + 3, Math.round(y) + 0.5)
          g.lineTo(px + s - 3, Math.round(y) + 0.5)
          g.stroke()
        })
      },
      dispose() {
        if (drag) ctx.document.cancel()
        drag = null
      },
    }
  },
})
