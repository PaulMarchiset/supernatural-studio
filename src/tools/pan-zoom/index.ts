// Outil de référence : déplacer (glisser) et zoomer (molette, centrée sur le
// curseur). Écrit uniquement la vue dans la session.
// Raccourcis : H, double-clic = ajuster, Alt+clic = zoom arrière, clic = zoom avant
// si « Zoom au clic » est activé. La molette zoome aussi avec les autres outils.

import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'

const MIN_ZOOM = 0.02
const MAX_ZOOM = 32

/** Zoome d'un facteur en gardant le point écran (sx, sy) fixe. */
export function zoomAt(ctx: ToolContext, factor: number, sx: number, sy: number): void {
  const v = ctx.view()
  const [vw, vh] = ctx.viewportSize()
  const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, v.zoom * factor))
  const k = zoom / v.zoom
  // Le centre de l'image (vw/2 + pan) s'éloigne du curseur proportionnellement.
  const cx = vw / 2 + v.panX
  const cy = vh / 2 + v.panY
  ctx.session.setView({ zoom, panX: sx + (cx - sx) * k - vw / 2, panY: sy + (cy - sy) * k - vh / 2, fit: false })
}

export default defineTool({
  id: 'pan-zoom',
  name: 'Main / zoom',
  icon: 'hand',
  shortcut: 'h',
  cursor: 'grab',
  order: 0,
  options: {
    clickZoom: { type: 'bool', label: 'Zoom au clic', help: 'Alt+clic : zoom arrière', default: false, hidden: true },
    wheelSpeed: { type: 'number', label: 'Vitesse molette', default: 1, min: 0.2, max: 3, step: 0.1, hidden: true },
  },
  create(ctx) {
    let drag: { x: number; y: number; panX: number; panY: number; moved: boolean } | null = null
    let lastClick = 0

    return {
      onPointerDown(e: ToolPointerEvent) {
        const v = ctx.view()
        drag = { x: e.screen[0], y: e.screen[1], panX: v.panX, panY: v.panY, moved: false }
        ctx.setCursor('grabbing')
      },
      onPointerMove(e) {
        if (!drag) return
        const dx = e.screen[0] - drag.x
        const dy = e.screen[1] - drag.y
        if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true
        if (drag.moved) ctx.session.setView({ panX: drag.panX + dx, panY: drag.panY + dy, zoom: ctx.view().zoom, fit: false })
      },
      onPointerUp(e) {
        const wasDrag = drag?.moved
        drag = null
        ctx.setCursor('grab')
        if (wasDrag) return
        const now = performance.now()
        if (now - lastClick < 300) {
          ctx.session.setView({ fit: true })
          lastClick = 0
          return
        }
        lastClick = now
        if (ctx.options().clickZoom) zoomAt(ctx, e.altKey ? 0.5 : 2, e.screen[0], e.screen[1])
      },
      onWheel(e) {
        const speed = Number(ctx.options().wheelSpeed ?? 1)
        zoomAt(ctx, Math.exp(-e.deltaY * 0.0015 * speed), e.screen[0], e.screen[1])
        return true
      },
      onKeyDown(e) {
        if (e.key === '0' && (e.ctrlKey || e.metaKey)) {
          ctx.session.setView({ fit: true })
          return true
        }
        if (e.key === '1' && (e.ctrlKey || e.metaKey)) {
          const [vw, vh] = ctx.viewportSize()
          zoomAt(ctx, 1 / ctx.view().zoom, vw / 2, vh / 2)
          return true
        }
        return false
      },
    }
  },
})
