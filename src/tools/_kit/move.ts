// Déplacer le masque du calque actif : test « à l'intérieur », translation
// vectorielle (toutes les formes) ou raster (pixels décalés, nouvel asset),
// geste de glisser (une annulation) et décalage aux flèches.

import type { Vec2 } from '../../document/params'
import { upsertAsset, upsertMask } from '../../document/ops'
import type { Mask, MaskShape, Project, RasterAsset } from '../../document/types'
import type { ToolContext, ToolPointerEvent } from '../contract'
import { activeMask, drawAnts, MaskOutline, uvToScreen } from './overlay'
import { decodeMask, encodeMask, primeDecoded, type MaskBuffer } from './raster'

// --- inclusion -----------------------------------------------------------------------

/** Enroulement non nul (même règle que le remplissage). */
export function pointInPolygon(pts: Vec2[], x: number, y: number): boolean {
  let w = 0
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i]
    const [bx, by] = pts[(i + 1) % pts.length]
    const cross = (bx - ax) * (y - ay) - (x - ax) * (by - ay)
    if (ay <= y) {
      if (by > y && cross > 0) w++
    } else if (by <= y && cross < 0) w--
  }
  return w !== 0
}

/** Le point uv est-il dans la forme ? */
export function pointInShape(s: MaskShape, u: number, v: number): boolean {
  if (s.type === 'rect') {
    return u >= Math.min(s.x, s.x + s.w) && u <= Math.max(s.x, s.x + s.w) && v >= Math.min(s.y, s.y + s.h) && v <= Math.max(s.y, s.y + s.h)
  }
  if (s.type === 'ellipse') {
    if (!s.rx || !s.ry) return false
    const dx = (u - s.cx) / s.rx
    const dy = (v - s.cy) / s.ry
    return dx * dx + dy * dy <= 1
  }
  return s.points.length >= 3 && pointInPolygon(s.points, u, v)
}

/** Valeur du masque raster (0..1) au point uv, plus proche voisin ; 0 hors cadre. */
export function sampleMask(buf: MaskBuffer, u: number, v: number): number {
  const x = Math.floor(u * buf.width)
  const y = Math.floor(v * buf.height)
  if (x < 0 || y < 0 || x >= buf.width || y >= buf.height) return 0
  return buf.data[y * buf.width + x] / 255
}

/** Le point uv est-il dans le masque (union des formes ; raster > 0,5) ? */
export function insideMask(p: Project, mask: Mask | null | undefined, [u, v]: Vec2): boolean {
  if (!mask) return false
  if (mask.kind === 'vector') return mask.shapes.some((s) => pointInShape(s, u, v))
  const a = p.assets[mask.assetId]
  const buf = a ? decodeMask(a) : null
  return !!buf && sampleMask(buf, u, v) > 0.5
}

// --- translation ----------------------------------------------------------------------

export function translateShape(s: MaskShape, du: number, dv: number): MaskShape {
  if (s.type === 'rect') return { ...s, x: s.x + du, y: s.y + dv }
  if (s.type === 'ellipse') return { ...s, cx: s.cx + du, cy: s.cy + dv }
  return { type: 'polygon', points: s.points.map(([x, y]): Vec2 => [x + du, y + dv]) }
}

/** Décale un tampon de (dx, dy) pixels entiers : ce qui sort est perdu, ce qui entre vaut 0. */
export function shiftBuffer(buf: MaskBuffer, dx: number, dy: number): MaskBuffer {
  const { width: w, height: h, data } = buf
  const out = new Uint8Array(w * h)
  const x0 = Math.max(0, dx)
  const x1 = Math.min(w, w + dx)
  if (x1 > x0)
    for (let y = 0; y < h; y++) {
      const sy = y - dy
      if (sy < 0 || sy >= h) continue
      out.set(data.subarray(sy * w + x0 - dx, sy * w + x1 - dx), y * w + x0)
    }
  return { width: w, height: h, data: out }
}

/** Décalage en pixels du masque raster ; `minStep` = au moins 1 px dans le sens demandé (flèches). */
export function rasterShift(du: number, dv: number, w: number, h: number, minStep = false): Vec2 {
  let dx = Math.round(du * w)
  let dy = Math.round(dv * h)
  if (minStep) {
    if (du && !dx) dx = Math.sign(du)
    if (dv && !dy) dy = Math.sign(dv)
  }
  return [dx, dy]
}

/**
 * Projet où le masque `orig` est décalé de (du, dv) uv, en repartant toujours
 * de l'état d'origine (`origAsset` pour un raster) : pas d'accumulation
 * d'arrondis pendant un glisser.
 */
export function translateMaskFrom(p: Project, orig: Mask, origAsset: RasterAsset | undefined, du: number, dv: number, minStep = false): Project {
  if (orig.kind === 'vector') return upsertMask(p, { ...orig, shapes: orig.shapes.map((s) => translateShape(s, du, dv)) })
  if (!origAsset) return p
  const buf = decodeMask(origAsset)
  if (!buf) return p
  const [dx, dy] = rasterShift(du, dv, buf.width, buf.height, minStep)
  if (!dx && !dy) return p.assets[origAsset.id] === origAsset ? p : upsertAsset(p, origAsset)
  const shifted = shiftBuffer(buf, dx, dy)
  const asset = encodeMask(origAsset.id, shifted)
  primeDecoded(asset, shifted)
  return upsertAsset(p, asset)
}

/** Maj : garde l'axe dominant (horizontal ou vertical). */
export function constrainDelta([dx, dy]: Vec2, axis: boolean): Vec2 {
  if (!axis) return [dx, dy]
  return Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy]
}

/** Flèches : décalage en pixels image (1, Maj : 10), ou null si ce n'est pas une flèche. */
export function arrowDelta(key: string, shift: boolean): Vec2 | null {
  const s = shift ? 10 : 1
  if (key === 'ArrowLeft') return [-s, 0]
  if (key === 'ArrowRight') return [s, 0]
  if (key === 'ArrowUp') return [0, -s]
  if (key === 'ArrowDown') return [0, s]
  return null
}

// --- geste ----------------------------------------------------------------------------------

const RASTER_MS = 90

interface MoveGesture {
  project0: Project
  mask: Mask
  asset: RasterAsset | undefined
  start: Vec2
  startScreen: Vec2
  /** Décalage courant, pixels image. */
  delta: Vec2
  moved: boolean
  lastApply: number
  applied: Vec2
}

/**
 * Déplacement du masque actif par glisser : start() si le point est dans le
 * masque, move(), end() (une annulation). Un appui sans glisser n'écrit rien
 * (end() renvoie 'click' : l'outil décide, ex. désélectionner).
 */
export class MaskMove {
  private ctx: ToolContext
  private g: MoveGesture | null = null
  private outline = new MaskOutline()

  constructor(ctx: ToolContext) {
    this.ctx = ctx
  }

  get active(): boolean {
    return this.g !== null
  }

  /** Le point uv est-il dans le masque du calque actif ? */
  hit(uv: Vec2): boolean {
    return insideMask(this.ctx.document.get(), activeMask(this.ctx), uv)
  }

  start(e: ToolPointerEvent): boolean {
    const p = this.ctx.document.get()
    const m = activeMask(this.ctx)
    if (!m || !insideMask(p, m, e.uv)) return false
    this.ctx.document.begin('Déplacer la sélection')
    const asset = m.kind === 'raster' ? p.assets[m.assetId] : undefined
    this.g = { project0: p, mask: m, asset, start: e.image, startScreen: e.screen, delta: [0, 0], moved: false, lastApply: 0, applied: [0, 0] }
    this.ctx.setCursor('move')
    return true
  }

  private write(now: boolean): void {
    const g = this.g
    if (!g) return
    const t = performance.now()
    if (g.mask.kind === 'raster' && !now && t - g.lastApply < RASTER_MS) return
    if (g.applied[0] === g.delta[0] && g.applied[1] === g.delta[1]) return
    g.lastApply = t
    g.applied = g.delta
    const [iw, ih] = this.ctx.imageSize()
    const du = g.delta[0] / Math.max(1, iw)
    const dv = g.delta[1] / Math.max(1, ih)
    const { mask, asset } = g
    this.ctx.document.apply('Déplacer la sélection', (p) => translateMaskFrom(p, mask, asset, du, dv))
  }

  move(e: ToolPointerEvent): void {
    const g = this.g
    if (!g) return
    if (Math.hypot(e.screen[0] - g.startScreen[0], e.screen[1] - g.startScreen[1]) > 3) g.moved = true
    if (!g.moved) return
    g.delta = constrainDelta([e.image[0] - g.start[0], e.image[1] - g.start[1]], e.shiftKey)
    this.write(false)
    this.ctx.requestOverlay()
  }

  /** Fin du geste : 'moved' (écrit, une annulation), 'click' (rien écrit) ou null. */
  end(): 'moved' | 'click' | null {
    const g = this.g
    if (!g) return null
    if (!g.moved) {
      this.g = null
      this.ctx.document.cancel()
      return 'click'
    }
    this.write(true)
    this.g = null
    this.ctx.document.commit()
    this.ctx.requestOverlay()
    return 'moved'
  }

  cancel(): void {
    if (!this.g) return
    this.g = null
    this.ctx.document.cancel()
    this.ctx.requestOverlay()
  }

  /** Contour d'origine décalé du déplacement courant (fluide même si l'asset suit à 90 ms). */
  draw(gfx: CanvasRenderingContext2D, phase: number): void {
    const g = this.g
    if (!g) return
    const [iw, ih] = this.ctx.imageSize()
    const du = g.delta[0] / Math.max(1, iw)
    const dv = g.delta[1] / Math.max(1, ih)
    const paths = this.outline.get(g.project0, g.mask).map((pts) => pts.map(([u, v]) => uvToScreen(this.ctx, [u + du, v + dv])))
    drawAnts(gfx, paths, phase)
  }

  /** Flèches : décale le masque actif de 1 px image (Maj : 10). true = touche consommée. */
  nudge(e: KeyboardEvent): boolean {
    if (this.g || e.ctrlKey || e.metaKey || e.altKey) return false
    const d = arrowDelta(e.key, e.shiftKey)
    const m = activeMask(this.ctx)
    if (!d || !m) return false
    const [iw, ih] = this.ctx.imageSize()
    if (!iw || !ih) return false
    const p = this.ctx.document.get()
    const asset = m.kind === 'raster' ? p.assets[m.assetId] : undefined
    this.ctx.document.apply('Décaler la sélection', (q) => translateMaskFrom(q, m, asset, d[0] / iw, d[1] / ih, true), {
      coalesce: `nudge:${m.id}`,
    })
    return true
  }
}
