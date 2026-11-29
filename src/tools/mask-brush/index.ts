// Pinceau de masque → masque raster (asset u8, 1 canal) du calque actif ou
// d'une nouvelle région. Alt = gomme, Maj+clic = ligne droite depuis le
// dernier point, Ctrl+glisser dans le masque = le déplacer (Maj = axe), Ctrl
// ailleurs au début du trait = nouvelle région, flèches = décaler le masque de
// 1 px (Maj : 10), [ ] ou Alt+molette = taille (Maj : dureté). Un trait = une
// annulation ; l'asset est remplacé (nouvel objet) au plus toutes les 90 ms.
// Un masque vectoriel existant est rastérisé au premier trait.

import type { Vec2 } from '../../document/params'
import { defineTool, type ToolContext, type ToolPointerEvent } from '../contract'
import { brushRadius, imageToMask, stampDab, stepHardness, stepSize, strokeSegment } from './brush'
import { MaskMove } from '../_kit/move'
import { activeMask, drawActiveMask, MaskOutline, startAnts } from '../_kit/overlay'
import { decodeMask, downsample, type MaskBuffer } from '../_kit/raster'
import { maskToBuffer, rasterSizeFor, resolveTarget, wantsNewRegion, writeRaster, type Target } from '../_kit/region'

const PUBLISH_MS = 90
const VEIL_MAX = 1024

interface Stroke {
  layerId: string
  maskId: string
  mask: Target['mask']
  buf: MaskBuffer
  last: Vec2
  carry: number
  erase: boolean
  lastPublish: number
  dirty: boolean
}

/** Voile : assombrit ce qui est hors du masque (image réduite, mise en cache). */
class Veil {
  private key: unknown = null
  private canvas: OffscreenCanvas | null = null

  draw(g: CanvasRenderingContext2D, ctx: ToolContext, key: unknown, buf: MaskBuffer | null): void {
    if (!buf || typeof OffscreenCanvas === 'undefined') return
    if (key !== this.key || !this.canvas) {
      this.key = key
      const small = downsample(buf, VEIL_MAX)
      const c = new OffscreenCanvas(small.width, small.height)
      const c2 = c.getContext('2d')
      if (!c2) return
      const img = c2.createImageData(small.width, small.height)
      for (let i = 0; i < small.data.length; i++) img.data[i * 4 + 3] = Math.round((255 - small.data[i]) * 0.55)
      c2.putImageData(img, 0, 0)
      this.canvas = c
    }
    const [x, y, w, h] = ctx.view().imageRect()
    g.save()
    g.imageSmoothingEnabled = true
    g.drawImage(this.canvas, x, y, w, h)
    g.restore()
  }
}

export default defineTool({
  id: 'mask-brush',
  name: 'Pinceau de masque',
  icon: 'brush',
  shortcut: 'b',
  cursor: 'none',
  order: 12,
  options: {
    size: { type: 'number', label: 'Taille', default: 120, min: 1, max: 2000, step: 1, unit: 'px', scale: 'log' },
    hardness: { type: 'number', label: 'Dureté', default: 60, min: 0, max: 100, step: 1, unit: '%' },
    veil: { type: 'bool', label: 'Voile', default: true },
    newRegion: { type: 'bool', label: 'Nouvelle région', default: false },
  },
  create(ctx) {
    let stroke: Stroke | null = null
    /** Dernier point peint (pour Maj+clic), en pixels du masque. */
    let lastPoint: { maskId: string; p: Vec2 } | null = null
    let hover: Vec2 | null = null
    let alt = false
    let ctrl = false
    /** Ctrl enfoncé au-dessus du masque : curseur « déplacer » au lieu du cercle. */
    let moveHover = false
    let hoverUv: Vec2 | null = null
    let version = 0
    const outline = new MaskOutline()
    const mover = new MaskMove(ctx)
    let cursor = 'none'
    const updateCursor = () => {
      moveHover = !stroke && !mover.active && ctrl && !!hoverUv && mover.hit(hoverUv)
      const next = moveHover || mover.active ? 'move' : 'none'
      if (next !== cursor) ctx.setCursor((cursor = next))
    }
    const veil = new Veil()
    const ants = startAnts(ctx)
    const opts = () => {
      const o = ctx.options()
      return {
        size: Math.max(1, Number(o.size ?? 120)),
        hardness: Math.max(0, Math.min(1, Number(o.hardness ?? 60) / 100)),
        veil: o.veil !== false,
        newRegion: !!o.newRegion,
      }
    }
    const radiusAt = (e: ToolPointerEvent, buf: MaskBuffer) =>
      brushRadius(opts().size, ctx.imageSize()[0], buf.width, e.pointerType === 'pen' ? Math.max(0.05, e.pressure) : 1)

    const publish = (now: boolean) => {
      const s = stroke
      if (!s || !s.dirty) return
      const t = performance.now()
      if (!now && t - s.lastPublish < PUBLISH_MS) return
      s.lastPublish = t
      s.dirty = false
      version++
      const buf = { ...s.buf, data: s.buf.data.slice() }
      ctx.document.apply('Pinceau de masque', (p) => writeRaster(p, s, buf))
    }

    const paint = (e: ToolPointerEvent) => {
      const s = stroke
      if (!s) return
      const [iw, ih] = ctx.imageSize()
      const p = imageToMask(e.image, iw, ih, s.buf.width, s.buf.height)
      const r = radiusAt(e, s.buf)
      s.carry = strokeSegment(s.buf, s.last, p, r, opts().hardness, s.erase, s.carry)
      s.last = p
      s.dirty = true
      publish(false)
    }

    /** [ ] (ou Alt + molette) : taille ; avec Maj : dureté. */
    const resize = (dir: 1 | -1, hardnessToo: boolean) => {
      const { size, hardness } = opts()
      if (hardnessToo) ctx.setOption('hardness', stepHardness(hardness * 100, dir))
      else ctx.setOption('size', stepSize(size, dir))
      ctx.requestOverlay()
    }

    const end = () => {
      const s = stroke
      if (!s) return
      publish(true)
      stroke = null
      lastPoint = { maskId: s.maskId, p: s.last }
      ctx.document.commit()
    }

    return {
      onPointerDown(e) {
        if (e.button !== 0) return
        const [iw, ih] = ctx.imageSize()
        if (!iw) return
        alt = e.altKey
        if ((e.ctrlKey || e.metaKey) && mover.start(e)) return updateCursor()
        const { newRegion, hardness } = opts()
        const active = ctx.activeLayer()
        ctx.document.begin(e.altKey ? 'Gomme de masque' : 'Pinceau de masque')
        let made: Target | null = null
        ctx.document.apply('Pinceau de masque', (p) => {
          made = resolveTarget(p, active?.id ?? null, wantsNewRegion(active, newRegion, e.ctrlKey || e.metaKey))
          return made.project
        })
        const t = made as Target | null
        if (!t) return ctx.document.cancel()
        const proj = ctx.document.get()
        const [mw, mh] = rasterSizeFor(proj, t.mask, iw, ih)
        if (!mw || !mh) return ctx.document.cancel()
        const base = maskToBuffer(proj, t.mask, mw, mh, iw, e.altKey ? 255 : 0)
        const buf = { width: base.width, height: base.height, data: base.data.slice() }
        const p = imageToMask(e.image, iw, ih, buf.width, buf.height)
        stroke = { layerId: t.layerId, maskId: t.maskId, mask: t.mask, buf, last: p, carry: 0, erase: e.altKey, lastPublish: 0, dirty: true }
        if (t.region) ctx.session.setActiveLayer(t.layerId)
        if (e.shiftKey && lastPoint?.maskId === t.maskId) {
          stroke.last = lastPoint.p
          paint(e)
        } else stampDab(buf, p[0], p[1], radiusAt(e, buf), hardness, e.altKey)
        publish(true)
      },
      onPointerMove(e) {
        hover = e.screen
        hoverUv = e.uv
        alt = e.altKey
        ctrl = e.ctrlKey || e.metaKey
        if (mover.active) mover.move(e)
        else paint(e)
        updateCursor()
        ctx.requestOverlay()
      },
      onPointerUp(e) {
        if (mover.active) {
          mover.end()
          updateCursor()
          return
        }
        if (stroke) paint(e)
        end()
      },
      onPointerLeave() {
        hover = hoverUv = null
        updateCursor()
        ctx.requestOverlay()
      },
      onPointerCancel() {
        mover.cancel()
        updateCursor()
        if (!stroke) return
        stroke = null
        ctx.document.cancel()
      },
      onWheel(e) {
        // Alt + molette = taille (indépendant de la disposition du clavier).
        if (!e.altKey || stroke) return false
        resize(e.deltaY < 0 ? 1 : -1, e.shiftKey)
        return true
      },
      onKeyDown(e) {
        if (e.key === 'Escape' && mover.active) {
          mover.cancel()
          updateCursor()
          return true
        }
        if (e.key === '[' || e.key === ']' || e.key === '{' || e.key === '}') {
          resize(e.key === ']' || e.key === '}' ? 1 : -1, e.shiftKey)
          return true
        }
        if (e.key === 'Control' || e.key === 'Meta') {
          ctrl = true
          updateCursor()
          ctx.requestOverlay()
          return false
        }
        if (!stroke && mover.nudge(e)) return true
        if (e.key !== 'Alt') return false
        alt = true
        ctx.requestOverlay()
        return true
      },
      onKeyUp(e) {
        if (e.key === 'Control' || e.key === 'Meta') {
          ctrl = false
          updateCursor()
          ctx.requestOverlay()
          return false
        }
        if (e.key !== 'Alt') return false
        alt = false
        ctx.requestOverlay()
        return true
      },
      drawOverlay(g) {
        const { veil: showVeil, size, hardness } = opts()
        if (showVeil) {
          if (stroke) veil.draw(g, ctx, version, stroke.buf)
          else {
            const m = activeMask(ctx)
            const a = m?.kind === 'raster' ? ctx.document.get().assets[m.assetId] : undefined
            if (a) veil.draw(g, ctx, a, decodeMask(a))
          }
        }
        if (mover.active) return mover.draw(g, ants.phase())
        drawActiveMask(g, ctx, outline, ants.phase())
        if (!hover || moveHover) return
        const r = (size / 2) * ctx.view().zoom
        const [x, y] = hover
        g.save()
        g.lineWidth = 1
        for (const [rad, color] of [
          [r, '#000'],
          [r + 1, '#fff'],
        ] as const) {
          g.strokeStyle = color
          g.beginPath()
          g.arc(x, y, Math.max(1, rad), 0, Math.PI * 2)
          g.stroke()
        }
        if (hardness < 1 && r * hardness > 3) {
          g.setLineDash([2, 3])
          g.strokeStyle = '#fff'
          g.beginPath()
          g.arc(x, y, r * hardness, 0, Math.PI * 2)
          g.stroke()
        }
        g.setLineDash([])
        // Croix au centre ; trait seul = gomme.
        g.strokeStyle = '#000'
        g.fillStyle = '#fff'
        g.fillRect(x - 4, y - 1, 9, 3)
        if (!alt) g.fillRect(x - 1, y - 4, 3, 9)
        g.beginPath()
        g.moveTo(x - 3, y + 0.5)
        g.lineTo(x + 4, y + 0.5)
        if (!alt) {
          g.moveTo(x + 0.5, y - 3)
          g.lineTo(x + 0.5, y + 4)
        }
        g.stroke()
        g.restore()
      },
      dispose() {
        ants.stop()
        mover.end()
        end()
      },
    }
  },
})
