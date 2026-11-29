// Géométrie de la ligne d'étirement, en pixels image (y vers le bas). Pur.

export type P2 = [number, number]

/** Angle (degrés, -180..180) de la direction a → b. */
export function angleOf(a: P2, b: P2): number {
  return (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI
}

/** Arrondit à un multiple de `step` degrés, ramené dans -180..180. */
export function snapAngle(deg: number, step = 15): number {
  const s = Math.round(deg / step) * step
  return ((((s + 180) % 360) + 360) % 360) - 180
}

/** Vecteurs unitaires le long de la ligne (t) et normal (n, côté « bas » pour 0°). */
export function axes(deg: number): { t: P2; n: P2 } {
  const a = (deg * Math.PI) / 180
  const t: P2 = [Math.cos(a), Math.sin(a)]
  return { t, n: [-t[1], t[0]] }
}

/** Déplace o de v projeté sur n (glisser la ligne perpendiculairement à elle-même). */
export function slideAlongNormal(o: P2, delta: P2, deg: number): P2 {
  const { n } = axes(deg)
  const k = delta[0] * n[0] + delta[1] * n[1]
  return [o[0] + n[0] * k, o[1] + n[1] * k]
}

/**
 * Segment de la ligne (passant par o, angle deg) coupé au rectangle [0,w]×[0,h].
 * Renvoie null si la ligne ne traverse pas le rectangle.
 */
export function clipLine(o: P2, deg: number, w: number, h: number): [P2, P2] | null {
  const { t } = axes(deg)
  let lo = -Infinity
  let hi = Infinity
  for (const [p, d, max] of [
    [o[0], t[0], w],
    [o[1], t[1], h],
  ] as const) {
    if (Math.abs(d) < 1e-9) {
      if (p < 0 || p > max) return null
      continue
    }
    const a = (0 - p) / d
    const b = (max - p) / d
    lo = Math.max(lo, Math.min(a, b))
    hi = Math.min(hi, Math.max(a, b))
  }
  if (lo > hi) return null
  return [
    [o[0] + t[0] * lo, o[1] + t[1] * lo],
    [o[0] + t[0] * hi, o[1] + t[1] * hi],
  ]
}
