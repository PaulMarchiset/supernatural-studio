// Outil « Ligne d'étirement » pour l'effet pixel-stretch :
// - glisser = déplacer la ligne (Maj : perpendiculairement à elle-même) ;
// - glisser la poignée de rotation, ou Alt+glisser = tourner (Maj : pas de 15°) ;
// - Échap pendant le geste = annuler.
// Écrit les paramètres `origin` et `angle` du calque (image-clé si animés).

import { valueAt } from '../../document/animation'
import { setParam } from '../../document/ops'
import type { Layer } from '../../document/types'
import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'
import { angleOf, axes, clipLine, slideAlongNormal, snapAngle, type P2 } from './geometry'

const EFFECT_ID = 'pixel-stretch'
const HANDLE_DIST = 90 // px écran entre l'origine et la poignée de rotation
const HIT = 10

const isStretch = (l: Layer | null): l is Extract<Layer, { kind: 'effect' }> => l?.kind === 'effect' && l.effectId === EFFECT_ID

function frameTime(ctx: ToolContext): number {
  const fps = ctx.document.get().timeline.fps
  return Math.round(ctx.session.get().time * fps) / fps
}

/** État courant de la ligne, en pixels image. */
function read(ctx: ToolContext): { origin: P2; angle: number; direction: string } | null {
  const layer = ctx.activeLayer()
  if (!isStretch(layer)) return null
  const t = frameTime(ctx)
  const [w, h] = ctx.imageSize()
  const uv = (valueAt(layer.params.origin ?? [0.5, 0.5], t) as P2) ?? [0.5, 0.5]
  return {
    origin: [uv[0] * w, uv[1] * h],
    angle: Number(valueAt(layer.params.angle ?? 0, t) ?? 0),
    direction: String(valueAt(layer.params.direction ?? 'down', t) ?? 'down'),
  }
}

export default defineTool({
  id: 'stretch-line',
  name: "Ligne d'étirement",
  icon: 'move-vertical',
  shortcut: 'e',
  cursor: 'move',
  order: 40,
  appliesTo: isStretch,
  create(ctx) {
    let drag: { mode: 'move' | 'rotate'; start: P2; origin: P2; layerId: string } | null = null

    const handlePos = (s: { origin: P2; angle: number }): P2 => {
      const v = ctx.view()
      const o = v.imageToScreen(s.origin[0], s.origin[1])
      const { t } = axes(s.angle)
      return [o[0] + t[0] * HANDLE_DIST, o[1] + t[1] * HANDLE_DIST]
    }

    const write = (layerId: string, key: 'origin' | 'angle', value: P2 | number) => {
      const time = frameTime(ctx)
      ctx.document.apply("Ligne d'étirement", (p) => setParam(p, layerId, key, value, time))
    }

    return {
      onPointerDown(e: ToolPointerEvent) {
        const s = read(ctx)
        const layer = ctx.activeLayer()
        if (!s || !layer || e.button !== 0) return
        const [hx, hy] = handlePos(s)
        const onHandle = Math.hypot(e.screen[0] - hx, e.screen[1] - hy) <= HIT
        drag = { mode: onHandle || e.altKey ? 'rotate' : 'move', start: e.image, origin: s.origin, layerId: layer.id }
        ctx.document.begin(drag.mode === 'rotate' ? "Tourner la ligne d'étirement" : "Déplacer la ligne d'étirement")
      },
      onPointerMove(e) {
        if (!drag) {
          const s = read(ctx)
          if (!s) return
          const [hx, hy] = handlePos(s)
          ctx.setCursor(Math.hypot(e.screen[0] - hx, e.screen[1] - hy) <= HIT || e.altKey ? 'crosshair' : 'move')
          return
        }
        const s = read(ctx)
        if (!s) return
        const [w, h] = ctx.imageSize()
        if (drag.mode === 'rotate') {
          let deg = angleOf(drag.origin, e.image)
          if (e.shiftKey) deg = snapAngle(deg)
          write(drag.layerId, 'angle', Math.round(deg * 10) / 10)
        } else {
          const delta: P2 = [e.image[0] - drag.start[0], e.image[1] - drag.start[1]]
          const o: P2 = e.shiftKey ? slideAlongNormal(drag.origin, delta, s.angle) : [drag.origin[0] + delta[0], drag.origin[1] + delta[1]]
          write(drag.layerId, 'origin', [o[0] / Math.max(1, w), o[1] / Math.max(1, h)])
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
        const s = read(ctx)
        if (!s) return
        const [w, h] = ctx.imageSize()
        const v = ctx.view()
        const seg = clipLine(s.origin, s.angle, w, h)
        if (seg) {
          const a = v.imageToScreen(seg[0][0], seg[0][1])
          const b = v.imageToScreen(seg[1][0], seg[1][1])
          g.lineWidth = 3
          g.strokeStyle = '#000'
          g.beginPath()
          g.moveTo(a[0], a[1])
          g.lineTo(b[0], b[1])
          g.stroke()
          g.lineWidth = 1
          g.strokeStyle = '#fff'
          g.setLineDash([6, 4])
          g.stroke()
          g.setLineDash([])
        }
        // Repères du sens d'étirement : petits traits du côté étiré.
        const o = v.imageToScreen(s.origin[0], s.origin[1])
        const { t, n } = axes(s.angle)
        const sides = s.direction === 'both' ? [1, -1] : [s.direction === 'up' ? -1 : 1]
        g.lineWidth = 1
        for (const sd of sides) {
          for (const k of [-24, 0, 24]) {
            const x = o[0] + t[0] * k
            const y = o[1] + t[1] * k
            g.strokeStyle = '#000'
            g.lineWidth = 3
            g.beginPath()
            g.moveTo(x, y)
            g.lineTo(x + n[0] * sd * 14, y + n[1] * sd * 14)
            g.stroke()
            g.strokeStyle = '#fff'
            g.lineWidth = 1
            g.stroke()
          }
        }
        // Poignées carrées : origine, rotation.
        const square = (x: number, y: number, size: number) => {
          g.fillStyle = '#fff'
          g.strokeStyle = '#000'
          g.lineWidth = 1
          g.fillRect(x - size / 2, y - size / 2, size, size)
          g.strokeRect(x - size / 2 + 0.5, y - size / 2 + 0.5, size - 1, size - 1)
        }
        square(o[0], o[1], 10)
        const [hx, hy] = handlePos(s)
        square(hx, hy, 8)
      },
    }
  },
})
