// Pinceau de fluidité : peint des traits dans le paramètre `strokes` du calque
// « Fluidité » actif. Un trait = une annulation (begin / commit).
// Taille : [ ] ou Alt + molette. Échap annule le trait en cours.

import { defineTool, type ToolPointerEvent } from '../contract'
import {
  accumulates,
  effectivePressure,
  isLiquifyLayer,
  layerStrokes,
  makePoint,
  minPointDistance,
  stepSize,
  writeStrokes,
} from './brush'
import { STROKE_MODES, type Stroke, type StrokeMode } from './strokes'

const MODE_LABELS: Record<StrokeMode, string> = {
  push: 'Pousser',
  'twirl-cw': 'Tourner ↻',
  'twirl-ccw': 'Tourner ↺',
  pucker: 'Contracter',
  bloat: 'Dilater',
  reconstruct: 'Reconstruire',
  freeze: 'Geler',
  thaw: 'Dégeler',
}

/** Intervalle des touches quand le pinceau reste immobile (tourner, contracter…). */
const HOLD_MS = 40

export default defineTool({
  id: 'liquify-brush',
  name: 'Fluidité',
  icon: 'waves',
  shortcut: 'w',
  cursor: 'crosshair',
  order: 40,
  options: {
    mode: { type: 'enum', label: 'Mode', default: 'push', options: STROKE_MODES.map((value) => ({ value, label: MODE_LABELS[value] })) },
    size: { type: 'number', label: 'Taille', unit: 'px', default: 300, min: 4, max: 4000, step: 1, scale: 'log' },
    strength: { type: 'number', label: 'Force', default: 0.7, min: 0.01, max: 1, step: 0.01 },
    pressure: { type: 'bool', label: 'Pression', default: true },
  },
  appliesTo: isLiquifyLayer,
  create(ctx) {
    const currentSize = () => Number(ctx.options().size) || 300
    /** [ ] et Alt + molette écrivent l'option : la barre d'options suit. */
    const resize = (steps: number) => {
      ctx.setOption('size', stepSize(currentSize(), steps))
      ctx.requestOverlay()
    }

    let hover: [number, number] | null = null // px image
    let drawing: {
      layerId: string
      base: Stroke[]
      stroke: Stroke
      last: [number, number] // px image du dernier point
      lastUv: [number, number]
      lastPressure: number
    } | null = null
    let frame = 0
    let timer: ReturnType<typeof setInterval> | null = null

    const time = () => ctx.session.get().time

    const flush = () => {
      frame = 0
      const d = drawing
      if (!d) return
      const strokes = [...d.base, { ...d.stroke, points: [...d.stroke.points] }]
      ctx.document.apply('Fluidité', (p) => writeStrokes(p, d.layerId, strokes, time()))
    }
    const scheduleFlush = () => {
      if (!frame) frame = requestAnimationFrame(flush)
    }
    const stopTimer = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    const end = (keep: boolean) => {
      stopTimer()
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      if (!drawing) return
      if (keep) {
        flush()
        ctx.document.commit()
      } else ctx.document.cancel()
      drawing = null
    }

    const addPoint = (e: ToolPointerEvent, force: boolean) => {
      const d = drawing
      if (!d) return
      const dist = Math.hypot(e.image[0] - d.last[0], e.image[1] - d.last[1])
      if (!force && dist < minPointDistance(d.stroke.size)) return
      const pressure = effectivePressure(e.pointerType, e.pressure, ctx.options().pressure !== false)
      d.stroke.points.push(makePoint(e.uv, pressure))
      d.last = [e.image[0], e.image[1]]
      d.lastUv = [e.uv[0], e.uv[1]]
      d.lastPressure = pressure
      scheduleFlush()
    }

    return {
      onPointerDown(e) {
        if (e.button !== 0) return
        const layer = ctx.activeLayer()
        const [iw, ih] = ctx.imageSize()
        if (!layer || !isLiquifyLayer(layer) || !iw || !ih) return
        const o = ctx.options()
        const mode = (STROKE_MODES.includes(o.mode as StrokeMode) ? o.mode : 'push') as StrokeMode
        const pressure = effectivePressure(e.pointerType, e.pressure, o.pressure !== false)
        ctx.document.begin('Fluidité')
        drawing = {
          layerId: layer.id,
          base: layerStrokes(layer, time()),
          stroke: {
            mode,
            size: currentSize(),
            strength: Math.min(1, Math.max(0, Number(o.strength) || 0.7)),
            points: [makePoint(e.uv, pressure)],
            t0: Math.round(time() * 1000) / 1000,
          },
          last: [e.image[0], e.image[1]],
          lastUv: [e.uv[0], e.uv[1]],
          lastPressure: pressure,
        }
        hover = [e.image[0], e.image[1]]
        scheduleFlush()
        if (accumulates(mode)) {
          // Pinceau maintenu : répète le dernier point (l'effet s'accumule sur place).
          timer = setInterval(() => {
            const d = drawing
            if (!d) return
            d.stroke.points.push(makePoint(d.lastUv, d.lastPressure))
            scheduleFlush()
          }, HOLD_MS)
        }
      },
      onPointerMove(e) {
        hover = [e.image[0], e.image[1]]
        if (drawing) addPoint(e, false)
        ctx.requestOverlay()
      },
      onPointerUp(e) {
        if (!drawing) return
        addPoint(e, false)
        end(true)
      },
      onPointerLeave() {
        hover = null
        ctx.requestOverlay()
      },
      onPointerCancel() {
        // Le navigateur a repris le geste : on garde ce qui a été peint.
        end(true)
      },
      onWheel(e) {
        if (!e.altKey) return false
        resize(e.deltaY < 0 ? 1 : -1)
        return true
      },
      onKeyDown(e) {
        if (e.ctrlKey || e.metaKey) return false
        if (e.key === '[' || e.key === ']') {
          resize(e.key === ']' ? 1 : -1)
          return true
        }
        if (e.key === 'Escape' && drawing) {
          end(false)
          return true
        }
        return false
      },
      drawOverlay(g) {
        if (!hover || !isLiquifyLayer(ctx.activeLayer())) return
        const v = ctx.view()
        const [cx, cy] = v.imageToScreen(hover[0], hover[1])
        const half = Math.max(2, (currentSize() / 2) * v.zoom)
        const mode = drawing?.stroke.mode ?? (ctx.options().mode as StrokeMode)
        const x = Math.round(cx - half) + 0.5
        const y = Math.round(cy - half) + 0.5
        const s = Math.round(half * 2)
        g.save()
        // Geler / dégeler : contour pointillé.
        g.setLineDash(mode === 'freeze' || mode === 'thaw' ? [4, 4] : [])
        g.lineWidth = 3
        g.strokeStyle = '#000'
        g.strokeRect(x, y, s, s)
        g.lineWidth = 1
        g.strokeStyle = '#fff'
        g.strokeRect(x, y, s, s)
        g.setLineDash([])
        g.fillStyle = '#000'
        g.fillRect(Math.round(cx) - 2, Math.round(cy) - 2, 4, 4)
        g.fillStyle = '#fff'
        g.fillRect(Math.round(cx) - 1, Math.round(cy) - 1, 2, 2)
        g.restore()
      },
      dispose() {
        end(true)
        hover = null
      },
    }
  },
})
