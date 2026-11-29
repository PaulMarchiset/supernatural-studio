// Géométrie pure de l'outil Progression.

import type { Vec2 } from '../../document/params'

/**
 * Maj : contraint la direction from → to à un multiple de 45°, mesuré en
 * pixels (w×h) pour que « 45° » le soit à l'écran sur une image non carrée.
 */
export function snapDirection(from: Vec2, to: Vec2, w: number, h: number): Vec2 {
  const dx = (to[0] - from[0]) * w
  const dy = (to[1] - from[1]) * h
  const len = Math.hypot(dx, dy)
  if (len === 0) return to
  const step = Math.PI / 4
  const a = Math.round(Math.atan2(dy, dx) / step) * step
  return [from[0] + (Math.cos(a) * len) / w, from[1] + (Math.sin(a) * len) / h]
}
