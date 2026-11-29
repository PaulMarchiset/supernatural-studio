// Sélection rectangle → masque du calque actif ou nouvelle région.
// Glisser = rectangle (Maj = carré, Alt = depuis le centre, Ctrl = nouvelle
// région), poignées carrées = redimensionner ; en mode Remplacer : glisser à
// l'intérieur du masque = le déplacer (Maj = axe), clic = désélectionner ;
// flèches = décaler de 1 px (Maj : 10) ; Échap = annuler le geste.

import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext } from '../contract'
import { clampRect, handlePoints, hitPoint, rectFromDrag, rectToShape, replaceShape, resizeRect, shapeToRect, type Rect } from './geometry'
import { MaskMove } from '../_kit/move'
import { activeMask, drawActiveMask, drawAnts, drawHandle, HANDLE, MaskOutline, startAnts } from '../_kit/overlay'
import type { SelectMode } from '../_kit/raster'
import { applyShape, clearMask, MODE_OPTIONS, resolveTarget, wantsNewRegion, type Target } from '../_kit/region'

type Drag =
  | { kind: 'new'; a: Vec2; b: Vec2; sa: Vec2; sb: Vec2; square: boolean; center: boolean; force: boolean }
  | { kind: 'resize'; maskId: string; index: number; handle: number; r0: Rect }

/** Rectangles des formes 'rect' du masque vectoriel actif (pixels image). */
function editableRects(ctx: ToolContext): { index: number; rect: Rect }[] {
  const m = activeMask(ctx)
  const [iw, ih] = ctx.imageSize()
  if (!m || m.kind !== 'vector') return []
  return m.shapes.flatMap((s, index) => (s.type === 'rect' ? [{ index, rect: shapeToRect(s, iw, ih) }] : []))
}

/** Curseur de chaque poignée (ordre de HANDLES). */
const HANDLE_CURSORS = ['nwse', 'ns', 'nesw', 'ew', 'nwse', 'ns', 'nesw', 'ew'].map((c) => `${c}-resize`)

function toScreen(ctx: ToolContext, pts: Vec2[]): Vec2[] {
  const v = ctx.view()
  return pts.map(([x, y]) => v.imageToScreen(x, y))
}

export default defineTool({
  id: 'select-rect',
  name: 'Sélection rectangle',
  icon: 'square-dashed',
  shortcut: 'm',
  cursor: 'crosshair',
  order: 10,
  options: {
    mode: { type: 'enum', label: 'Mode', default: 'replace', options: MODE_OPTIONS },
    feather: { type: 'number', label: 'Contour', default: 0, min: 0, max: 400, step: 1, unit: 'px' },
    newRegion: { type: 'bool', label: 'Nouvelle région', default: false },
  },
  create(ctx) {
    let drag: Drag | null = null
    let hover: Vec2 | null = null
    const outline = new MaskOutline()
    const mover = new MaskMove(ctx)
    const ants = startAnts(ctx)
    /** Le déplacement par glisser n'existe qu'en mode Remplacer (Ajouter / Soustraire partent de l'intérieur). */
    const canMove = (e: { ctrlKey: boolean; metaKey: boolean }) => opts().mode === 'replace' && !e.ctrlKey && !e.metaKey
    const opts = () => {
      const o = ctx.options()
      return { mode: String(o.mode ?? 'replace') as SelectMode, feather: Number(o.feather ?? 0), newRegion: !!o.newRegion }
    }

    const hitHandle = (screen: Vec2) => {
      for (const { index, rect } of editableRects(ctx)) {
        const h = hitPoint(toScreen(ctx, handlePoints(rect)), screen, HANDLE)
        if (h >= 0) return { index, handle: h, rect }
      }
      return null
    }

    /** Abandonne le geste (Échap, perte du pointeur). */
    const abort = () => {
      mover.cancel()
      if (drag?.kind === 'resize') ctx.document.cancel()
      drag = null
      ctx.requestOverlay()
    }

    const finish = () => {
      const d = drag
      drag = null
      if (!d) return
      if (d.kind === 'resize') {
        ctx.document.commit()
        return
      }
      const [iw, ih] = ctx.imageSize()
      const { mode, feather, newRegion } = opts()
      const moved = Math.max(Math.abs(d.sb[0] - d.sa[0]), Math.abs(d.sb[1] - d.sa[1])) > 3
      const r = moved ? clampRect(rectFromDrag(d.a, d.b, d.square, d.center), iw, ih) : null
      if (!r) {
        // Clic simple : désélectionner (seulement en mode Remplacer).
        const m = activeMask(ctx)
        if (!moved && mode === 'replace' && m && !d.force) ctx.document.apply('Désélectionner', (p) => clearMask(p, m.id))
        ctx.requestOverlay()
        return
      }
      let made: Target | null = null
      const active = ctx.activeLayer()
      ctx.document.apply('Sélection rectangle', (p) => {
        const t = resolveTarget(p, active?.id ?? null, wantsNewRegion(active, newRegion, d.force))
        made = t
        return applyShape(t, rectToShape(r, iw, ih), mode, feather, iw, ih)
      })
      const t = made as Target | null
      if (t?.region) ctx.session.setActiveLayer(t.layerId)
    }

    return {
      onPointerDown(e) {
        if (e.button !== 0) return
        const [iw] = ctx.imageSize()
        if (!iw) return
        const h = hitHandle(e.screen)
        const m = activeMask(ctx)
        if (h && m) {
          ctx.document.begin('Modifier la sélection')
          drag = { kind: 'resize', maskId: m.id, index: h.index, handle: h.handle, r0: h.rect }
          return
        }
        if (canMove(e) && mover.start(e)) return
        drag = { kind: 'new', a: e.image, b: e.image, sa: e.screen, sb: e.screen, square: e.shiftKey, center: e.altKey, force: e.ctrlKey || e.metaKey }
      },
      onPointerMove(e) {
        hover = e.screen
        if (mover.active) return mover.move(e)
        if (!drag) {
          const h = hitHandle(e.screen)
          ctx.setCursor(h ? HANDLE_CURSORS[h.handle] : canMove(e) && mover.hit(e.uv) ? 'move' : 'crosshair')
          ctx.requestOverlay()
          return
        }
        if (drag.kind === 'new') {
          drag = { ...drag, b: e.image, sb: e.screen, square: e.shiftKey, center: e.altKey }
          ctx.requestOverlay()
          return
        }
        const [iw, ih] = ctx.imageSize()
        const r = clampRect(resizeRect(drag.r0, drag.handle, e.image), iw, ih)
        const { maskId, index } = drag
        if (r) ctx.document.apply('Modifier la sélection', (p) => replaceShape(p, maskId, index, rectToShape(r, iw, ih)))
      },
      onPointerUp() {
        if (mover.active) {
          // Appui sans glisser dans le masque = clic : désélectionner.
          const m = activeMask(ctx)
          if (mover.end() === 'click' && m) ctx.document.apply('Désélectionner', (p) => clearMask(p, m.id))
          ctx.setCursor('crosshair')
          return
        }
        finish()
      },
      onPointerLeave() {
        hover = null
        ctx.requestOverlay()
      },
      onPointerCancel() {
        abort()
      },
      onKeyDown(e) {
        if (e.key === 'Escape' && (drag || mover.active)) {
          abort()
          return true
        }
        return !drag && mover.nudge(e)
      },
      drawOverlay(g) {
        const phase = ants.phase()
        const d = drag
        if (mover.active) return mover.draw(g, phase)
        if (!(d?.kind === 'new' && opts().mode === 'replace')) drawActiveMask(g, ctx, outline, phase)
        if (d?.kind === 'new') {
          const [x, y, w, h] = rectFromDrag(d.a, d.b, d.square, d.center)
          drawAnts(g, [toScreen(ctx, [[x, y], [x + w, y], [x + w, y + h], [x, y + h]])], phase)
          return
        }
        const active = d?.kind === 'resize' ? d : null
        for (const { index, rect } of editableRects(ctx)) {
          const pts = toScreen(ctx, handlePoints(rect))
          const hot = active?.index === index ? active.handle : hover ? hitPoint(pts, hover, HANDLE) : -1
          pts.forEach((p, i) => drawHandle(g, p, i === hot))
        }
      },
      dispose() {
        ants.stop()
        mover.end()
        if (drag?.kind === 'resize') ctx.document.commit()
      },
    }
  },
})
