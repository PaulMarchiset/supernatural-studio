// Placement du calque média actif (ou du seul média du projet) : glisser =
// déplacer (Maj : un axe), coins = échelle (autour du centre), poignée du
// haut = rotation (Maj : pas de 15°), flèches = 1 px (Maj : 10). Écrit le
// placement du calque ; une valeur animée reçoit une image-clé au temps courant.

import { mediaCorners, resolvePlacement, setPlacement, type ResolvedPlacement } from '../../document/canvas'
import { placeTarget } from '../../document/media'
import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'
import { drawAnts, drawHandle } from '../_kit/overlay'
import { arrowDelta } from '../_kit/move'
import {
  constrainAxis,
  hitHandle,
  rotationFromDrag,
  rotationHandle,
  scaleCursor,
  scaleFromDrag,
  type Handle,
} from './geometry'

const frameTime = (ctx: ToolContext) => {
  const fps = ctx.document.get().timeline.fps
  return Math.round(ctx.session.get().time * fps) / fps
}

/** Calque visé, placement courant et coins du média (pixels canevas), ou null sans média à placer. */
function current(ctx: ToolContext): { id: string; pl: ResolvedPlacement; corners: Vec2[]; center: Vec2 } | null {
  const layer = placeTarget(ctx.document.get(), ctx.activeLayer())
  if (!layer) return null
  const [cw, ch] = ctx.imageSize()
  const [mw, mh] = ctx.mediaSize(layer.id)
  if (!cw || !ch || !mw || !mh) return null
  const pl = resolvePlacement(layer.placement, frameTime(ctx))
  const corners = mediaCorners(cw, ch, mw, mh, pl)
  return { id: layer.id, pl, corners, center: [cw / 2 + pl.x, ch / 2 + pl.y] }
}

const toScreen = (ctx: ToolContext, pts: Vec2[]): Vec2[] => {
  const v = ctx.view()
  return pts.map(([x, y]) => v.imageToScreen(x, y))
}

export default defineTool({
  id: 'place-media',
  name: 'Placer le média',
  icon: 'place',
  shortcut: 'v',
  cursor: 'move',
  order: 5,
  // Calque média actif (ou seul média du projet) qui peut bouger sur le canevas.
  appliesTo: (layer, project) => !!placeTarget(project, layer),
  create(ctx) {
    let drag: {
      handle: Handle
      start: ToolPointerEvent
      id: string
      pl: ResolvedPlacement
      center: Vec2
      centerScreen: Vec2
      moved: boolean
    } | null = null

    const cursorFor = (h: Handle, cur: NonNullable<ReturnType<typeof current>>) => {
      if (h.kind === 'rotate') return 'crosshair'
      if (h.kind === 'scale') {
        const [c, ...pts] = toScreen(ctx, [cur.center, ...cur.corners])
        return scaleCursor(c, pts[h.corner])
      }
      return 'move'
    }

    const write = (id: string, values: Partial<Record<'x' | 'y' | 'scale' | 'rotation', number>>) => {
      const t = frameTime(ctx)
      ctx.document.apply('Placer le média', (p) => setPlacement(p, id, values, t))
    }

    return {
      onPointerDown(e) {
        if (e.button !== 0) return
        const cur = current(ctx)
        if (!cur) return
        const handle = hitHandle(toScreen(ctx, cur.corners), e.screen)
        drag = { handle, start: e, id: cur.id, pl: cur.pl, center: cur.center, centerScreen: toScreen(ctx, [cur.center])[0], moved: false }
        ctx.document.begin(handle.kind === 'move' ? 'Déplacer le média' : handle.kind === 'scale' ? 'Échelle du média' : 'Rotation du média')
      },
      onPointerMove(e) {
        if (!drag) {
          const cur = current(ctx)
          if (cur) ctx.setCursor(cursorFor(hitHandle(toScreen(ctx, cur.corners), e.screen), cur))
          return
        }
        const d = drag
        if (!d.moved && Math.hypot(e.screen[0] - d.start.screen[0], e.screen[1] - d.start.screen[1]) < 2) return
        d.moved = true
        if (d.handle.kind === 'move') {
          const [dx, dy] = constrainAxis([e.image[0] - d.start.image[0], e.image[1] - d.start.image[1]], e.shiftKey)
          write(d.id, { x: Math.round(d.pl.x + dx), y: Math.round(d.pl.y + dy) })
        } else if (d.handle.kind === 'scale') {
          write(d.id, { scale: Number(scaleFromDrag(d.centerScreen, d.start.screen, e.screen, d.pl.scale).toFixed(4)) })
        } else {
          write(d.id, { rotation: rotationFromDrag(d.centerScreen, d.start.screen, e.screen, d.pl.rotation, e.shiftKey ? 15 : 0) })
        }
        ctx.requestOverlay()
      },
      onPointerUp() {
        if (!drag) return
        if (drag.moved) ctx.document.commit()
        else ctx.document.cancel()
        drag = null
        ctx.requestOverlay()
      },
      onPointerCancel() {
        if (drag) ctx.document.cancel()
        drag = null
      },
      onKeyDown(e) {
        const delta = arrowDelta(e.key, e.shiftKey)
        const cur = delta && current(ctx)
        if (!delta || !cur) return false
        const t = frameTime(ctx)
        ctx.document.apply('Déplacer le média', (p) => setPlacement(p, cur.id, { x: cur.pl.x + delta[0], y: cur.pl.y + delta[1] }, t), {
          coalesce: 'place-media:nudge',
        })
        return true
      },
      drawOverlay(g) {
        const cur = current(ctx)
        if (!cur) return
        const pts = toScreen(ctx, cur.corners)
        drawAnts(g, [pts], 0)
        const rot = rotationHandle(pts)
        const mid: Vec2 = [(pts[0][0] + pts[1][0]) / 2, (pts[0][1] + pts[1][1]) / 2]
        drawAnts(g, [[mid, rot]], 0, false)
        const active = drag?.moved ? drag.handle : null
        pts.forEach((p, i) => drawHandle(g, p, active?.kind === 'scale' && active.corner === i))
        drawHandle(g, rot, active?.kind === 'rotate')
      },
    }
  },
})
