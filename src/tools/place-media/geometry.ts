// Géométrie de l'outil de placement : poignées, échelle et rotation par
// glisser. Pur (coordonnées écran ou canevas, au choix de l'appelant).

import type { Vec2 } from '../../document/params'

export type Handle = { kind: 'scale'; corner: number } | { kind: 'rotate' } | { kind: 'move' }

/** Distance de la poignée de rotation au bord haut du média (px écran). */
export const ROTATE_OFFSET = 28

const sub = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]]
const len = (v: Vec2) => Math.hypot(v[0], v[1])

export function centroid(pts: Vec2[]): Vec2 {
  const n = Math.max(1, pts.length)
  return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n]
}

/** Poignée de rotation : milieu du bord haut (coins 0 → 1), décalé vers l'extérieur. */
export function rotationHandle(corners: Vec2[], offset = ROTATE_OFFSET): Vec2 {
  const [a, b] = corners
  const mid: Vec2 = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
  const c = centroid(corners)
  const out = sub(mid, c)
  const l = len(out) || 1
  return [mid[0] + (out[0] / l) * offset, mid[1] + (out[1] / l) * offset]
}

/** Poignée sous le point (écran) : coins (échelle), rotation, sinon déplacement. */
export function hitHandle(corners: Vec2[], p: Vec2, tolerance = 8): Handle {
  const rot = rotationHandle(corners)
  if (len(sub(p, rot)) <= tolerance) return { kind: 'rotate' }
  for (let i = 0; i < corners.length; i++) if (len(sub(p, corners[i])) <= tolerance) return { kind: 'scale', corner: i }
  return { kind: 'move' }
}

/** Échelle uniforme autour du centre : rapport des distances au centre. */
export function scaleFromDrag(center: Vec2, start: Vec2, current: Vec2, startScale: number): number {
  const d0 = len(sub(start, center))
  if (d0 < 1e-6) return startScale
  return Math.max(0.01, startScale * (len(sub(current, center)) / d0))
}

/** Angle en degrés ramené dans ]-180, 180]. */
export function normalizeDegrees(deg: number): number {
  let d = deg % 360
  if (d > 180) d -= 360
  if (d <= -180) d += 360
  return d
}

/** Rotation autour du centre (degrés, sens horaire à l'écran) ; `snap` en degrés (ex. 15 avec Maj). */
export function rotationFromDrag(center: Vec2, start: Vec2, current: Vec2, startRotation: number, snap = 0): number {
  const a0 = Math.atan2(start[1] - center[1], start[0] - center[0])
  const a1 = Math.atan2(current[1] - center[1], current[0] - center[0])
  let r = startRotation + ((a1 - a0) * 180) / Math.PI
  if (snap > 0) r = Math.round(r / snap) * snap
  return Number(normalizeDegrees(r).toFixed(3))
}

/** Maj : garde l'axe dominant. */
export function constrainAxis([dx, dy]: Vec2, on: boolean): Vec2 {
  if (!on) return [dx, dy]
  return Math.abs(dx) >= Math.abs(dy) ? [dx, 0] : [0, dy]
}

/** Curseur d'une poignée d'échelle selon la diagonale réelle à l'écran. */
export function scaleCursor(center: Vec2, corner: Vec2): string {
  const [dx, dy] = sub(corner, center)
  return dx * dy >= 0 ? 'nwse-resize' : 'nesw-resize'
}
