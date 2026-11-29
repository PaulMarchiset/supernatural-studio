// Courbes des images-clés : Bézier cubiques (comme en CSS / After Effects),
// maintien, et préréglages nommés.

import type { Ease } from './types'

export type EaseBezier = [number, number, number, number]

/** Préréglages proposés dans l'éditeur de courbe (ordre d'affichage). */
export const EASE_PRESETS: { id: string; label: string; ease: Ease | undefined }[] = [
  { id: 'linear', label: 'Linéaire', ease: undefined },
  { id: 'smooth', label: 'Douce', ease: [0.42, 0, 0.58, 1] },
  { id: 'in', label: 'Entrée', ease: [0.42, 0, 1, 1] },
  { id: 'out', label: 'Sortie', ease: [0, 0, 0.58, 1] },
  { id: 'strong', label: 'Forte', ease: [0.85, 0, 0.15, 1] },
  { id: 'overshoot', label: 'Élan', ease: [0.34, 1.56, 0.64, 1] },
  { id: 'hold', label: 'Maintien', ease: 'hold' },
]

/** Bézier équivalente à une courbe (linéaire → diagonale ; maintien : sans objet). */
export function toBezier(ease: Ease | undefined): EaseBezier | null {
  if (ease === 'hold') return null
  return ease ?? [1 / 3, 1 / 3, 2 / 3, 2 / 3]
}

export function sameEase(a: Ease | undefined, b: Ease | undefined): boolean {
  if (a === b) return true
  if (!Array.isArray(a) || !Array.isArray(b)) return false
  return a.every((x, i) => Math.abs(x - b[i]) < 1e-6)
}

/** Nettoie une courbe éditée : x bornés à 0..1, la diagonale redevient « linéaire ». */
export function normalizeEase(ease: Ease | undefined): Ease | undefined {
  if (ease === undefined || ease === 'hold') return ease
  const [x1, y1, x2, y2] = ease
  const b: EaseBezier = [Math.min(1, Math.max(0, x1)), y1, Math.min(1, Math.max(0, x2)), y2]
  const linear = Math.abs(b[0] - b[1]) < 1e-3 && Math.abs(b[2] - b[3]) < 1e-3
  return linear ? undefined : b
}

const bez = (a: number, b: number, s: number) => {
  const m = 1 - s
  return 3 * m * m * s * a + 3 * m * s * s * b + s * s * s
}
const bezD = (a: number, b: number, s: number) => {
  const m = 1 - s
  return 3 * m * m * a + 6 * m * s * (b - a) + 3 * s * s * (1 - b)
}

/** Progression `u` (0..1, temps) → progression de la valeur selon la courbe. */
export function easeAt(ease: Ease | undefined, u: number): number {
  if (ease === undefined) return u
  if (ease === 'hold') return u < 1 ? 0 : 1
  if (u <= 0) return 0
  if (u >= 1) return 1
  const x1 = Math.min(1, Math.max(0, ease[0]))
  const x2 = Math.min(1, Math.max(0, ease[2]))
  // Newton, puis dichotomie si la pente s'annule.
  let s = u
  for (let i = 0; i < 8; i++) {
    const err = bez(x1, x2, s) - u
    if (Math.abs(err) < 1e-6) return bez(ease[1], ease[3], s)
    const d = bezD(x1, x2, s)
    if (Math.abs(d) < 1e-6) break
    s -= err / d
  }
  let lo = 0
  let hi = 1
  s = u
  for (let i = 0; i < 40; i++) {
    const x = bez(x1, x2, s)
    if (Math.abs(x - u) < 1e-7) break
    if (x < u) lo = s
    else hi = s
    s = (lo + hi) / 2
  }
  return bez(ease[1], ease[3], s)
}
