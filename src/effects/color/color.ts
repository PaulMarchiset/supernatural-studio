// Couleur : calculs JS purs (gammes de teintes, uniforms). Testés dans
// color.test.ts.
//
// Les gammes (Rouges, Jaunes…) sont repérées par leur teinte OKLCh : chaque
// gamme pèse 1 sur sa teinte et décroît jusqu'aux teintes de ses voisines, si
// bien que les poids font toujours 1 au total (aucun trou, aucun doublon).

import type { PassContext, ResolvedParams, UniformValue } from '../contract'

export interface HueRange {
  /** Suffixe des paramètres (hueReds, satReds, lumReds…). */
  key: string
  label: string
  /** Teinte OKLCh du centre (degrés). */
  hue: number
}

/** Teintes OKLCh des couleurs pures sRGB, dans l'ordre du cercle. */
export const RANGES: HueRange[] = [
  { key: 'Reds', label: 'Rouges', hue: 29 },
  { key: 'Yellows', label: 'Jaunes', hue: 110 },
  { key: 'Greens', label: 'Verts', hue: 142 },
  { key: 'Cyans', label: 'Cyans', hue: 195 },
  { key: 'Blues', label: 'Bleus', hue: 264 },
  { key: 'Magentas', label: 'Magentas', hue: 328 },
]

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Écart de teinte signé b − a ramené dans [−180, 180[. */
export function hueDelta(a: number, b: number): number {
  return ((((b - a + 180) % 360) + 360) % 360) - 180
}

/**
 * Poids de chaque gamme pour une teinte donnée (même calcul que le shader) :
 * triangle lissé entre la gamme précédente et la suivante.
 */
export function rangeWeights(hue: number, ranges: HueRange[] = RANGES): number[] {
  const n = ranges.length
  return ranges.map((r, i) => {
    const d = hueDelta(r.hue, hue)
    const span = d >= 0 ? hueDelta(r.hue, ranges[(i + 1) % n].hue) : -hueDelta(ranges[(i - 1 + n) % n].hue, r.hue)
    const t = Math.min(1, Math.abs(d) / Math.max(1e-6, Math.abs(span)))
    const w = 1 - t
    return w * w * (3 - 2 * w)
  })
}

/** Largeurs (degrés) vers la gamme précédente et la suivante, pour le shader. */
export function rangeSpans(ranges: HueRange[] = RANGES): { prev: number[]; next: number[] } {
  const n = ranges.length
  return {
    prev: ranges.map((r, i) => Math.abs(hueDelta(ranges[(i - 1 + n) % n].hue, r.hue))),
    next: ranges.map((r, i) => Math.abs(hueDelta(r.hue, ranges[(i + 1) % n].hue))),
  }
}

/** Courbe neutre (la diagonale) ? */
const isNeutralCurve = (v: unknown): boolean =>
  !Array.isArray(v) ||
  (v.length >= 2 && v.every((p) => Array.isArray(p) && Math.abs(Number(p[0]) - Number(p[1])) < 1e-6) && Number(v[0][0]) === 0 && Number(v[v.length - 1][0]) === 1)

export function colorUniforms(p: ResolvedParams, _ctx: PassContext): Record<string, UniformValue> {
  const shifts: number[] = []
  let ranges = false
  for (const r of RANGES) {
    const h = num(p[`hue${r.key}`])
    const s = num(p[`sat${r.key}`]) / 100
    const l = num(p[`lum${r.key}`]) / 100
    shifts.push(h, s, l)
    if (h || s || l) ranges = true
  }
  const spans = rangeSpans()
  return {
    u_rangeHue: RANGES.map((r) => r.hue),
    u_rangePrev: spans.prev,
    u_rangeNext: spans.next,
    u_rangeShift: shifts,
    u_useRanges: ranges,
    u_useCurves: !['curve', 'curveR', 'curveG', 'curveB'].every((k) => isNeutralCurve(p[k])),
    u_useHsl: num(p.hue) !== 0 || num(p.saturation) !== 0 || num(p.vibrance) !== 0 || ranges,
  }
}
