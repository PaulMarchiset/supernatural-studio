// Géométrie du rectangle de sélection, en pixels image (pur).

import type { Vec2 } from '../../document/params'
import type { MaskShape, Project } from '../../document/types'
import { upsertMask } from '../../document/ops'

/** x, y, largeur, hauteur (pixels image, largeur et hauteur ≥ 0). */
export type Rect = [number, number, number, number]

function normalize(x0: number, y0: number, x1: number, y1: number): Rect {
  return [Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0)]
}

/** Rectangle d'un glisser de `a` à `b` ; Maj = carré, Alt = depuis le centre. */
export function rectFromDrag(a: Vec2, b: Vec2, square: boolean, fromCenter: boolean): Rect {
  let dx = b[0] - a[0]
  let dy = b[1] - a[1]
  if (square) {
    const s = Math.max(Math.abs(dx), Math.abs(dy))
    dx = (dx < 0 ? -1 : 1) * s
    dy = (dy < 0 ? -1 : 1) * s
  }
  return fromCenter ? normalize(a[0] - dx, a[1] - dy, a[0] + dx, a[1] + dy) : normalize(a[0], a[1], a[0] + dx, a[1] + dy)
}

/** Intersection avec l'image ; null si vide. */
export function clampRect([x, y, w, h]: Rect, iw: number, ih: number): Rect | null {
  const x0 = Math.max(0, x)
  const y0 = Math.max(0, y)
  const x1 = Math.min(iw, x + w)
  const y1 = Math.min(ih, y + h)
  return x1 > x0 && y1 > y0 ? [x0, y0, x1 - x0, y1 - y0] : null
}

export function rectToShape([x, y, w, h]: Rect, iw: number, ih: number): MaskShape {
  return { type: 'rect', x: x / iw, y: y / ih, w: w / iw, h: h / ih }
}

export function shapeToRect(s: Extract<MaskShape, { type: 'rect' }>, iw: number, ih: number): Rect {
  return [s.x * iw, s.y * ih, s.w * iw, s.h * ih]
}

/** Poignées : coins et milieux des côtés, position relative dans le rectangle. */
export const HANDLES: Vec2[] = [
  [0, 0],
  [0.5, 0],
  [1, 0],
  [1, 0.5],
  [1, 1],
  [0.5, 1],
  [0, 1],
  [0, 0.5],
]

export function handlePoints([x, y, w, h]: Rect): Vec2[] {
  return HANDLES.map(([hx, hy]) => [x + hx * w, y + hy * h])
}

/** Déplace les côtés tenus par la poignée jusqu'au point `p` (le rectangle peut se retourner). */
export function resizeRect([x, y, w, h]: Rect, handle: number, p: Vec2): Rect {
  const [hx, hy] = HANDLES[handle]
  let x0 = x
  let y0 = y
  let x1 = x + w
  let y1 = y + h
  if (hx === 0) x0 = p[0]
  if (hx === 1) x1 = p[0]
  if (hy === 0) y0 = p[1]
  if (hy === 1) y1 = p[1]
  return normalize(x0, y0, x1, y1)
}

/** Index du point le plus proche à moins de `radius`, ou -1. */
export function hitPoint(points: Vec2[], p: Vec2, radius: number): number {
  let best = -1
  let bestD = radius
  points.forEach(([x, y], i) => {
    const d = Math.max(Math.abs(x - p[0]), Math.abs(y - p[1]))
    if (d <= bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** Remplace la forme `index` d'un masque vectoriel. */
export function replaceShape(p: Project, maskId: string, index: number, shape: MaskShape): Project {
  const m = p.masks[maskId]
  if (!m || m.kind !== 'vector' || !m.shapes[index]) return p
  const shapes = m.shapes.slice()
  shapes[index] = shape
  return upsertMask(p, { ...m, shapes })
}
