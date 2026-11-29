// Format des traits de fluidité (donnée source du calque, paramètre `strokes`).
// Dupliqué volontairement dans src/tools/liquify-brush/strokes.ts : l'effet et
// l'outil ne s'importent pas l'un l'autre. Garder les deux fichiers identiques.

export const STROKE_MODES = ['push', 'twirl-cw', 'twirl-ccw', 'pucker', 'bloat', 'reconstruct', 'freeze', 'thaw'] as const

export type StrokeMode = (typeof STROKE_MODES)[number]

export interface StrokePoint {
  /** Coordonnées normalisées de l'image, (0,0) = haut-gauche. */
  x: number
  y: number
  /** 0..1 (1 à la souris). */
  pressure: number
}

export interface Stroke {
  mode: StrokeMode
  points: StrokePoint[]
  /** Diamètre du pinceau, pixels de l'image pleine résolution. */
  size: number
  /** 0..1. */
  strength: number
  /** Temps de la timeline (s) auquel le trait a été peint. Informatif. */
  t0?: number
}

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Lit la valeur brute du paramètre `strokes` ; ignore les entrées invalides. */
export function parseStrokes(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return []
  const out: Stroke[] = []
  for (const s of value) {
    if (!s || typeof s !== 'object') continue
    const st = s as Partial<Stroke>
    if (!STROKE_MODES.includes(st.mode as StrokeMode)) continue
    if (!Array.isArray(st.points) || !isNum(st.size) || !isNum(st.strength)) continue
    if (!st.points.every((p) => p && isNum(p.x) && isNum(p.y))) continue
    out.push(st as Stroke)
  }
  return out
}
