// Caméra : calculs JS purs (uniforms). Testés dans zoom.test.ts.
// Position en % de la largeur / hauteur de l'image (+X : la caméra va à
// droite, l'image glisse à gauche).
// Facteur d'agrandissement = Zoom (animable, ◆) × (1 + Vitesse)^temps : les
// images-clés font un zoom piloté, la vitesse un zoom continu.

import type { PassContext, ResolvedParams, UniformValue } from '../contract'

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Agrandissement minimal / maximal (évite les divisions par zéro et l'infini). */
export const MIN_SCALE = 0.01
export const MAX_SCALE = 1000

/** Facteur d'agrandissement au temps t (zoom en %, vitesse en % par seconde). */
export function zoomScale(zoom: number, speed: number, t: number): number {
  const base = Math.max(MIN_SCALE, zoom / 100)
  const growth = Math.max(0.01, 1 + speed / 100)
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, base * Math.pow(growth, t)))
}

/** Déplacement de la caméra en px image. */
export function cameraOffset(x: number, y: number, ctx: Pick<PassContext, 'imageWidth' | 'imageHeight'>): [number, number] {
  return [(x / 100) * ctx.imageWidth, (y / 100) * ctx.imageHeight]
}

export function zoomUniforms(p: ResolvedParams, ctx: PassContext): Record<string, UniformValue> {
  const t = (p.lecture === false ? 0 : ctx.time) + num(p.temps)
  return {
    u_scale: zoomScale(num(p.zoom, 100), num(p.vitesse), t),
    u_offset: cameraOffset(num(p.x), num(p.y), ctx),
    u_angleRad: (num(p.rotation) * Math.PI) / 180,
    u_blur: Math.max(0, num(p.flou)) / 100,
  }
}
