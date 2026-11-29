// Rastérisation du pinceau de masque (pur) : profil de touche, tampons le long
// d'un segment, conversions pixels image → pixels du masque.

import type { Vec2 } from '../../document/params'
import type { MaskBuffer } from '../_kit/raster'

/** Opacité d'une touche à la distance relative d (0 = centre, 1 = bord), dureté 0..1. */
export function dabAlpha(d: number, hardness: number): number {
  if (d >= 1) return 0
  if (d <= hardness) return 1
  const t = (d - hardness) / (1 - hardness)
  return 1 - t * t * (3 - 2 * t)
}

/** Point image → pixels du masque (le masque couvre toute l'image). */
export function imageToMask([x, y]: Vec2, iw: number, ih: number, mw: number, mh: number): Vec2 {
  return [(x * mw) / Math.max(1, iw), (y * mh) / Math.max(1, ih)]
}

/** Rayon en pixels du masque d'un pinceau de `size` pixels image (diamètre). */
export function brushRadius(size: number, iw: number, mw: number, pressure = 1): number {
  return Math.max(0.5, ((size / 2) * mw * pressure) / Math.max(1, iw))
}

/**
 * Pose une touche centrée en (cx, cy) (pixels du masque, centres en i + 0,5).
 * Peindre = max ; gommer = min(…, 255 − touche) : repasser ne cumule pas.
 */
export function stampDab(buf: MaskBuffer, cx: number, cy: number, radius: number, hardness: number, erase: boolean): void {
  const { width: w, height: h, data } = buf
  // Bord antialiasé : transition d'au moins 1 px centrée sur le rayon, même à dureté 100 %.
  const outer = radius + 0.5
  const hard = Math.min(hardness, Math.max(0, (radius - 0.5) / outer))
  const x0 = Math.max(0, Math.floor(cx - outer))
  const x1 = Math.min(w - 1, Math.ceil(cx + outer))
  const y0 = Math.max(0, Math.floor(cy - outer))
  const y1 = Math.min(h - 1, Math.ceil(cy + outer))
  const inv = 1 / outer
  for (let y = y0; y <= y1; y++) {
    const dy = (y + 0.5 - cy) * inv
    for (let x = x0; x <= x1; x++) {
      const dx = (x + 0.5 - cx) * inv
      const a = dabAlpha(Math.sqrt(dx * dx + dy * dy), hard)
      if (a <= 0) continue
      const v = Math.round(a * 255)
      const i = y * w + x
      if (erase) {
        if (255 - v < data[i]) data[i] = 255 - v
      } else if (v > data[i]) data[i] = v
    }
  }
}

export const SIZE_MIN = 1
export const SIZE_MAX = 2000

/** Taille suivante / précédente (pas de 20 %, au moins 1 px), bornée. */
export function stepSize(size: number, dir: 1 | -1): number {
  const next = dir > 0 ? Math.max(size + 1, Math.round(size * 1.2)) : Math.min(size - 1, Math.round(size / 1.2))
  return Math.max(SIZE_MIN, Math.min(SIZE_MAX, next))
}

/** Dureté (en %) par pas de 10, bornée à 0..100. */
export function stepHardness(percent: number, dir: 1 | -1): number {
  return Math.max(0, Math.min(100, Math.round(percent / 10) * 10 + dir * 10))
}

/** Espacement des touches : 15 % du rayon (≥ 0,5 px). */
export const spacingFor = (radius: number) => Math.max(0.5, radius * 0.15)

/**
 * Touches régulières de `from` (exclu, déjà posé) à `to`. `carry` = distance
 * déjà parcourue depuis la dernière touche ; renvoie la nouvelle.
 */
export function strokeSegment(
  buf: MaskBuffer,
  from: Vec2,
  to: Vec2,
  radius: number,
  hardness: number,
  erase: boolean,
  carry: number,
): number {
  const step = spacingFor(radius)
  const len = Math.hypot(to[0] - from[0], to[1] - from[1])
  let d = step - carry
  while (d <= len) {
    const t = len > 0 ? d / len : 0
    stampDab(buf, from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t, radius, hardness, erase)
    d += step
  }
  return len - (d - step)
}
