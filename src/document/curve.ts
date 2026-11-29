// Courbes de tons (paramètre `curve`) : points de contrôle dans le carré
// 0..1, interpolés par une spline cubique monotone (Fritsch–Carlson) — pas de
// dépassement entre deux points, comme les courbes de Lightroom. Le moteur en
// tire une table de 256 valeurs ; l'UI la dessine.

import type { Vec2 } from './params'

/** Courbe neutre : la diagonale. */
export const IDENTITY_CURVE: Vec2[] = [
  [0, 0],
  [1, 1],
]

/** Écart minimal entre deux points en x (un point ne peut pas en recouvrir un autre). */
export const MIN_GAP = 0.01

const clamp01 = (v: number) => Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0))

/**
 * Points triés, bornés au carré, sans doublon en x ; au moins deux points
 * (la diagonale si la valeur est invalide).
 */
export function normalizeCurve(points: unknown): Vec2[] {
  if (!Array.isArray(points)) return IDENTITY_CURVE.map((p) => [...p] as Vec2)
  const pts = points
    .filter((p): p is Vec2 => Array.isArray(p) && p.length >= 2)
    .map(([x, y]) => [clamp01(x), clamp01(y)] as Vec2)
    .sort((a, b) => a[0] - b[0])
  const out: Vec2[] = []
  for (const p of pts) if (!out.length || p[0] - out[out.length - 1][0] >= 1e-6) out.push(p)
  if (out.length >= 2) return out
  if (out.length === 1) return out[0][0] < 0.5 ? [out[0], [1, 1]] : [[0, 0], out[0]]
  return IDENTITY_CURVE.map((p) => [...p] as Vec2)
}

/** La courbe est-elle la diagonale (aucun effet) ? */
export function isIdentityCurve(points: unknown): boolean {
  const pts = normalizeCurve(points)
  return pts[0][0] === 0 && pts[pts.length - 1][0] === 1 && pts.every(([x, y]) => Math.abs(x - y) < 1e-6)
}

/** Pentes aux points (Fritsch–Carlson : monotone par morceaux, sans dépassement). */
function slopes(pts: Vec2[]): number[] {
  const n = pts.length
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / Math.max(1e-9, pts[i + 1][0] - pts[i][0]))
  const m = new Array<number>(n)
  m[0] = d[0]
  m[n - 1] = d[n - 2]
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const t = 3 / Math.sqrt(s)
      m[i] = t * a * d[i]
      m[i + 1] = t * b * d[i]
    }
  }
  return m
}

/** Évaluateur de la courbe : x ∈ 0..1 → y (constant avant le premier point et après le dernier). */
export function curveEvaluator(points: unknown): (x: number) => number {
  const pts = normalizeCurve(points)
  const m = slopes(pts)
  return (x: number) => {
    if (x <= pts[0][0]) return pts[0][1]
    const last = pts[pts.length - 1]
    if (x >= last[0]) return last[1]
    let i = 0
    while (i < pts.length - 2 && x > pts[i + 1][0]) i++
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[i + 1]
    const h = x1 - x0
    const t = (x - x0) / h
    const t2 = t * t
    const t3 = t2 * t
    return clamp01((2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * h * m[i] + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * h * m[i + 1])
  }
}

/** Table de `n` valeurs régulièrement espacées de x = 0 à x = 1. */
export function curveLut(points: unknown, n = 256): Float32Array {
  const f = curveEvaluator(points)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) out[i] = f(i / (n - 1))
  return out
}

/** Ajoute un point sur la courbe en x (y = valeur actuelle) ; renvoie les points et l'index du nouveau. */
export function addCurvePoint(points: unknown, x: number, y?: number): { points: Vec2[]; index: number } {
  const pts = normalizeCurve(points)
  const px = clamp01(x)
  const p: Vec2 = [px, clamp01(y ?? curveEvaluator(pts)(px))]
  const next = [...pts.filter((q) => Math.abs(q[0] - px) >= MIN_GAP), p].sort((a, b) => a[0] - b[0])
  return { points: next, index: next.indexOf(p) }
}

/** Déplace le point `index` en restant entre ses voisins (écart MIN_GAP). */
export function moveCurvePoint(points: Vec2[], index: number, x: number, y: number): Vec2[] {
  const pts = points.map((p) => [...p] as Vec2)
  const lo = index > 0 ? pts[index - 1][0] + MIN_GAP : 0
  const hi = index < pts.length - 1 ? pts[index + 1][0] - MIN_GAP : 1
  pts[index] = [Math.max(lo, Math.min(hi, clamp01(x))), clamp01(y)]
  return pts
}

/** Retire un point (on garde toujours au moins deux points). */
export function removeCurvePoint(points: Vec2[], index: number): Vec2[] {
  return points.length <= 2 ? points : points.filter((_, i) => i !== index)
}
