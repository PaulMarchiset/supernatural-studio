// Outil « Progression » : place le dégradé qui fait passer l'effet du calque
// actif de plein (poignée pleine) à nul (poignée vide).
// - glisser une poignée = la déplacer ;
// - glisser ailleurs = tracer un nouveau dégradé, du point d'appui au relâché
//   (Maj : angle par pas de 45°) ; crée une progression linéaire s'il n'y en a pas ;
// - Échap pendant le geste = annuler.
// Les points sont animables (image-clé au temps courant s'ils le sont déjà).

import { createFade, resolveFade, setFade, setFadePoint } from '../../document/fade'
import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'
import { drawHandle, uvToScreen } from '../_kit/overlay'
import { snapDirection } from './geometry'

const HIT = 9

function frameTime(ctx: ToolContext): number {
  const fps = ctx.document.get().timeline.fps
  return Math.round(ctx.session.get().time * fps) / fps
}

function current(ctx: ToolContext) {
  const layer = ctx.activeLayer()
  return layer ? { layer, fade: resolveFade(layer.fade, frameTime(ctx)) } : null
}

export default defineTool({
  id: 'fade-gradient',
  name: 'Progression',
  icon: 'gradient',
  shortcut: 'g',
  cursor: 'crosshair',
  order: 35,
  appliesTo: (layer) => layer !== null,
  create(ctx) {
    let drag: { mode: 'start' | 'end' | 'draw'; layerId: string; from: Vec2 } | null = null

    const hitHandle = (screen: Vec2): 'start' | 'end' | null => {
      const c = current(ctx)
      if (!c?.fade) return null
      for (const key of ['start', 'end'] as const) {
        const [x, y] = uvToScreen(ctx, c.fade[key])
        if (Math.abs(screen[0] - x) <= HIT && Math.abs(screen[1] - y) <= HIT) return key
      }
      return null
    }

    const write = (key: 'start' | 'end', uv: Vec2) => {
      if (!drag) return
      const time = frameTime(ctx)
      const id = drag.layerId
      ctx.document.apply('Progression', (p) => setFadePoint(p, id, key, uv, time))
    }

    return {
      onPointerDown(e: ToolPointerEvent) {
        const c = current(ctx)
        if (!c || e.button !== 0) return
        const handle = hitHandle(e.screen)
        drag = { mode: handle ?? 'draw', layerId: c.layer.id, from: e.uv }
        ctx.document.begin(handle ? 'Déplacer la progression' : 'Tracer la progression')
        if (!handle) {
          const id = c.layer.id
          if (!c.layer.fade) ctx.document.apply('Progression', (p) => setFade(p, id, createFade('linear')))
          write('start', e.uv)
          write('end', e.uv)
        }
      },
      onPointerMove(e) {
        if (!drag) {
          ctx.setCursor(hitHandle(e.screen) ? 'move' : 'crosshair')
          return
        }
        if (drag.mode === 'draw') {
          const [w, h] = ctx.imageSize()
          write('end', e.shiftKey ? snapDirection(drag.from, e.uv, w, h) : e.uv)
        } else {
          write(drag.mode, e.uv)
        }
      },
      onPointerUp() {
        if (!drag) return
        drag = null
        ctx.document.commit()
      },
      onPointerCancel() {
        if (!drag) return
        drag = null
        ctx.document.cancel()
      },
      onKeyDown(e) {
        if (e.key === 'Escape' && drag) {
          drag = null
          ctx.document.cancel()
          return true
        }
        return false
      },
      drawOverlay(g) {
        const c = current(ctx)
        if (!c?.fade) return
        const a = uvToScreen(ctx, c.fade.start)
        const b = uvToScreen(ctx, c.fade.end)
        g.save()
        const stroke = (draw: () => void) => {
          g.beginPath()
          draw()
          g.lineWidth = 3
          g.strokeStyle = '#000'
          g.setLineDash([])
          g.stroke()
          g.lineWidth = 1
          g.strokeStyle = '#fff'
          g.setLineDash([6, 4])
          g.stroke()
        }
        stroke(() => {
          g.moveTo(a[0], a[1])
          g.lineTo(b[0], b[1])
        })
        if (c.fade.kind === 'radial') {
          const r = Math.hypot(b[0] - a[0], b[1] - a[1])
          stroke(() => g.arc(a[0], a[1], r, 0, Math.PI * 2))
        } else {
          // Limites de la transition : perpendiculaires au début et à la fin.
          const len = Math.max(1e-6, Math.hypot(b[0] - a[0], b[1] - a[1]))
          const n: Vec2 = [-(b[1] - a[1]) / len, (b[0] - a[0]) / len]
          for (const p of [a, b])
            stroke(() => {
              g.moveTo(p[0] - n[0] * 40, p[1] - n[1] * 40)
              g.lineTo(p[0] + n[0] * 40, p[1] + n[1] * 40)
            })
        }
        g.restore()
        // Poignée pleine = côté où l'effet est entier (selon « Inverser »).
        drawHandle(g, a, !c.fade.invert)
        drawHandle(g, b, c.fade.invert)
      },
    }
  },
})

