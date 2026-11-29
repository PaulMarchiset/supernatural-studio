// Géométrie du lasso (pur) : tracé en pixels image → polygone uv du masque.

import type { Vec2 } from '../../document/params'
import type { MaskShape, Project } from '../../document/types'
import { upsertMask } from '../../document/ops'
import { polygonArea, simplifyPath } from '../_kit/raster'

/** Au-delà, les sommets d'un polygone (main levée) ne reçoivent pas de poignées. */
export const MAX_HANDLES = 48

export const dist = (a: Vec2, b: Vec2) => Math.hypot(a[0] - b[0], a[1] - b[1])

/** Ajoute `p` s'il est à au moins `minDist` du dernier point. */
export function appendIfFar(pts: Vec2[], p: Vec2, minDist: number): boolean {
  const last = pts[pts.length - 1]
  if (last && dist(last, p) < minDist) return false
  pts.push(p)
  return true
}

/** Le clic `p` (écran) ferme-t-il le polygone (près du premier sommet) ? */
export function closesAt(screenPts: Vec2[], p: Vec2, radius: number): boolean {
  return screenPts.length >= 3 && dist(screenPts[0], p) <= radius
}

/**
 * Tracé fermé (pixels image) → polygone uv simplifié, ou null s'il est
 * dégénéré (moins de 3 sommets ou aire < `minArea` px²).
 */
export function lassoToPolygon(pts: Vec2[], iw: number, ih: number, tolPx: number, minArea = 4): Vec2[] | null {
  if (pts.length < 3 || !iw || !ih) return null
  const clean = simplifyPath(pts, tolPx)
  if (clean.length < 3 || Math.abs(polygonArea(clean)) < minArea) return null
  return clean.map(([x, y]) => [x / iw, y / ih])
}

/** Polygones éditables (assez peu de sommets) d'une liste de formes. */
export function editablePolygons(shapes: MaskShape[]): { index: number; points: Vec2[] }[] {
  return shapes.flatMap((s, index) => (s.type === 'polygon' && s.points.length <= MAX_HANDLES ? [{ index, points: s.points }] : []))
}

/** Déplace un sommet d'un polygone d'un masque vectoriel. */
export function movePolygonPoint(p: Project, maskId: string, shape: number, point: number, uv: Vec2): Project {
  const m = p.masks[maskId]
  const s = m?.kind === 'vector' ? m.shapes[shape] : undefined
  if (!m || m.kind !== 'vector' || s?.type !== 'polygon' || !s.points[point]) return p
  const points = s.points.slice()
  points[point] = uv
  const shapes = m.shapes.slice()
  shapes[shape] = { type: 'polygon', points }
  return upsertMask(p, { ...m, shapes })
}
