// Déformation : calculs JS purs (uniforms dérivés des réglages). Testés dans
// warp.test.ts. Les tailles sont relatives au grand côté de l'image : le même
// réglage donne la même déformation sur une photo de 6000 px et sur un post
// de 1080 px, en aperçu comme à l'export.

import type { PassContext, ResolvedParams, UniformValue } from '../contract'

/** Nombre maximal d'octaves de bruit (paramètre Détail). */
export const MAX_DETAIL = 4
/** Largeur de la zone où la déformation s'éteint près des bords (Bords fixes), en part du grand côté. */
export const EDGE_FRACTION = 0.08

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Grand côté de l'image pleine résolution (px). */
export function longSide(ctx: Pick<PassContext, 'imageWidth' | 'imageHeight'>): number {
  return Math.max(1, ctx.imageWidth, ctx.imageHeight)
}

/**
 * Position dans le temps du bruit : la forme évolue à `speed` unités par
 * seconde ; `evolution` (animable) la décale à la main.
 */
export function noiseTime(time: number, speed: number, evolution: number): number {
  return time * speed + evolution
}

export function warpUniforms(p: ResolvedParams, ctx: PassContext): Record<string, UniformValue> {
  const long = longSide(ctx)
  return {
    // Amplitude maximale (px image) et taille d'une bosse (px image).
    u_amp: (Math.max(0, num(p.amount)) / 100) * long,
    u_cell: Math.max(1, (num(p.size, 40) / 100) * long),
    u_z: noiseTime(ctx.time, num(p.speed), num(p.evolution)),
    u_octaves: Math.max(1, Math.min(MAX_DETAIL, Math.round(num(p.detail, 2)))),
    u_edge: p.pin === false ? 0 : EDGE_FRACTION * long,
    u_axes: [Math.max(0, num(p.horizontal, 100)) / 100, Math.max(0, num(p.vertical, 100)) / 100],
  }
}
