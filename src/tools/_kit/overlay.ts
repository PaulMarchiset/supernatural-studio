// Surcouche commune des outils de sélection : contour en pointillés noir/blanc
// animé (« fourmis »), poignées carrées, contour du masque du calque actif.

import type { Vec2 } from '../../document/params'
import type { Mask, Project } from '../../document/types'
import type { ToolContext } from '../contract'
import { decodeMask, maskContours, shapeToPolygon } from './raster'

export const HANDLE = 7
const DASH = 4

/** Coordonnées uv → pixels CSS du viewer. */
export function uvToScreen(ctx: ToolContext, [u, v]: Vec2): Vec2 {
  const [iw, ih] = ctx.imageSize()
  return ctx.view().imageToScreen(u * iw, v * ih)
}

export function screenToUv(ctx: ToolContext, [x, y]: Vec2): Vec2 {
  const [iw, ih] = ctx.imageSize()
  const [ix, iy] = ctx.view().screenToImage(x, y)
  return [ix / Math.max(1, iw), iy / Math.max(1, ih)]
}

/** Contour noir/blanc en pointillés ; `phase` fait marcher les fourmis. */
export function drawAnts(g: CanvasRenderingContext2D, paths: Vec2[][], phase: number, closed = true): void {
  if (!paths.length) return
  g.save()
  g.lineWidth = 1
  g.lineJoin = 'miter'
  g.beginPath()
  for (const pts of paths) {
    pts.forEach(([x, y], i) => (i === 0 ? g.moveTo(x, y) : g.lineTo(x, y)))
    if (closed && pts.length > 2) g.closePath()
  }
  g.setLineDash([])
  g.strokeStyle = '#fff'
  g.stroke()
  g.setLineDash([DASH, DASH])
  g.lineDashOffset = -phase
  g.strokeStyle = '#000'
  g.stroke()
  g.restore()
}

/** Poignée carrée (blanche, bord noir ; pleine noire si active). */
export function drawHandle(g: CanvasRenderingContext2D, [x, y]: Vec2, active = false): void {
  const s = HANDLE
  const x0 = Math.round(x - s / 2) + 0.5
  const y0 = Math.round(y - s / 2) + 0.5
  g.save()
  g.setLineDash([])
  g.lineWidth = 1
  g.fillStyle = active ? '#000' : '#fff'
  g.strokeStyle = active ? '#fff' : '#000'
  g.fillRect(x0, y0, s - 1, s - 1)
  g.strokeRect(x0, y0, s - 1, s - 1)
  g.restore()
}

/** Contours uv d'un masque (formes ou marching squares), mis en cache par identité. */
export class MaskOutline {
  private key: unknown = null
  private value: Vec2[][] = []

  get(p: Project, mask: Mask | null | undefined): Vec2[][] {
    if (!mask) return []
    const key = mask.kind === 'raster' ? p.assets[mask.assetId] : mask
    if (key === this.key) return this.value
    this.key = key
    if (mask.kind === 'vector') {
      this.value = mask.shapes.map((s) => {
        const flat = shapeToPolygon(s, 1, 1, 96)
        const pts: Vec2[] = []
        for (let i = 0; i < flat.length; i += 2) pts.push([flat[i], flat[i + 1]])
        return pts
      })
    } else {
      const asset = p.assets[mask.assetId]
      const buf = asset ? decodeMask(asset) : null
      this.value = buf ? maskContours(buf) : []
    }
    return this.value
  }
}

/** Masque du calque actif. */
export function activeMask(ctx: ToolContext): Mask | null {
  const id = ctx.activeLayer()?.maskId
  return id ? (ctx.document.get().masks[id] ?? null) : null
}

/** Fait marcher les fourmis : redessine la surcouche à intervalle régulier. */
export function startAnts(ctx: ToolContext): { phase(): number; stop(): void } {
  let phase = 0
  const timer = setInterval(() => {
    phase = (phase + 1) % (DASH * 2)
    ctx.requestOverlay()
  }, 120)
  return { phase: () => phase, stop: () => clearInterval(timer) }
}

/** Dessine le contour du masque du calque actif. */
export function drawActiveMask(g: CanvasRenderingContext2D, ctx: ToolContext, outline: MaskOutline, phase: number): void {
  const paths = outline.get(ctx.document.get(), activeMask(ctx))
  drawAnts(
    g,
    paths.map((pts) => pts.map((p) => uvToScreen(ctx, p))),
    phase,
  )
}
