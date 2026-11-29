// Progression d'un calque (dégradé linéaire ou radial) : création, résolution
// au temps t, poids en un point (même calcul que le shader de composition),
// opérations sur le projet.

import { valueAt, writeSlot } from './animation'
import { updateLayer } from './ops'
import type { Vec2 } from './params'
import type { Animated, LayerFade, Project } from './types'

export interface ResolvedFade {
  kind: LayerFade['kind']
  start: Vec2
  end: Vec2
  invert: boolean
}

/** Progression par défaut : de gauche (effet plein) à droite (effet nul), ou radiale centrée. */
export function createFade(kind: LayerFade['kind']): LayerFade {
  return kind === 'linear'
    ? { kind, start: [0.3, 0.5], end: [0.7, 0.5], invert: false }
    : { kind, start: [0.5, 0.5], end: [0.85, 0.5], invert: false }
}

const point = (slot: Vec2 | Animated<Vec2>, time: number, fallback: Vec2): Vec2 => {
  const v = valueAt(slot as never, time)
  return Array.isArray(v) && v.length === 2 ? (v as Vec2) : fallback
}

export function resolveFade(fade: LayerFade | null | undefined, time: number): ResolvedFade | null {
  if (!fade) return null
  return { kind: fade.kind, start: point(fade.start, time, [0, 0.5]), end: point(fade.end, time, [1, 0.5]), invert: fade.invert }
}

const smooth = (t: number) => {
  const x = Math.min(1, Math.max(0, t))
  return x * x * (3 - 2 * x)
}

/**
 * Poids de l'effet (1 = plein, 0 = nul) au point uv, pour une image de
 * `width`×`height` px (les distances se mesurent en pixels : un dégradé radial
 * reste circulaire). Doit rester identique à COMPOSITE_FRAG.
 */
export function fadeWeight(f: ResolvedFade, [u, v]: Vec2, width: number, height: number): number {
  const px = (p: Vec2): Vec2 => [p[0] * width, p[1] * height]
  const [ax, ay] = px(f.start)
  const [bx, by] = px(f.end)
  const [x, y] = px([u, v])
  const dx = bx - ax
  const dy = by - ay
  const len2 = Math.max(dx * dx + dy * dy, 1e-6)
  const t = f.kind === 'linear' ? ((x - ax) * dx + (y - ay) * dy) / len2 : Math.hypot(x - ax, y - ay) / Math.sqrt(len2)
  const w = 1 - smooth(t)
  return f.invert ? 1 - w : w
}

export function setFade(p: Project, layerId: string, fade: LayerFade | null): Project {
  return updateLayer(p, layerId, (l) => ({ ...l, fade }))
}

/** Déplace un point du dégradé (image-clé au temps t si le point est animé). */
export function setFadePoint(p: Project, layerId: string, key: 'start' | 'end', value: Vec2, time: number): Project {
  return updateLayer(p, layerId, (l) =>
    l.fade ? { ...l, fade: { ...l.fade, [key]: writeSlot(l.fade[key] as never, time, value) as Vec2 | Animated<Vec2> } } : l,
  )
}

/** Signature pour les caches (change dès que le dégradé change). */
export function fadeSignature(f: ResolvedFade | null): string {
  return f ? `${f.kind}:${f.start.join(',')}:${f.end.join(',')}:${f.invert ? 1 : 0}` : ''
}
