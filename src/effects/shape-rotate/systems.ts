// Systèmes d'anneaux : un par centre (paramètre `points`), réglages propres
// dans le paramètre caché `systemes` (écrit par l'outil Centres) :
//   { r?: facteur du rayon (défaut 1), n?: anneaux en plus ou en moins (défaut 0) }
// La passe est répétée une fois par système ; chaque itération fait tourner
// le résultat des précédentes dans son disque (le dernier est au-dessus).
// Pur.

import type { ResolvedParams, Vec2 } from '../contract'

export const MAX_SYSTEMS = 8
export const MAX_RINGS = 64

export interface SystemSettings {
  r: number
  n: number
}

export interface SystemUniforms {
  u_sysCentre: [number, number]
  u_sysRadius: number
  u_sysRings: number
  u_sysSeed: number
  [name: string]: number | number[]
}

function isVec2(v: unknown): v is Vec2 {
  return Array.isArray(v) && v.length === 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])
}

export function centresOf(p: ResolvedParams): Vec2[] {
  return Array.isArray(p.points) ? (p.points as unknown[]).filter(isVec2).slice(0, MAX_SYSTEMS) : []
}

export function systemSettings(p: ResolvedParams, index: number): SystemSettings {
  const all = Array.isArray(p.systemes) ? (p.systemes as unknown[]) : []
  const s = all[index] as Partial<SystemSettings> | null | undefined
  const r = typeof s?.r === 'number' && Number.isFinite(s.r) && s.r > 0 ? s.r : 1
  const n = typeof s?.n === 'number' && Number.isFinite(s.n) ? Math.round(s.n) : 0
  return { r, n }
}

/** Nombre d'itérations de la passe (au moins 1 : sans centre, la passe recopie l'entrée). */
export function systemCount(p: ResolvedParams): number {
  return Math.max(1, centresOf(p).length)
}

/** Uniforms du système `index` : centre (uv), rayon (px image), anneaux, graine. */
export function systemUniforms(p: ResolvedParams, index: number): SystemUniforms {
  const centres = centresOf(p)
  if (index >= centres.length) return { u_sysCentre: [0.5, 0.5], u_sysRadius: 0, u_sysRings: 0, u_sysSeed: 0 }
  const { r, n } = systemSettings(p, index)
  const radius = Math.max(0, Number(p.rayon) || 0) * r
  const rings = Math.min(MAX_RINGS, Math.max(1, Math.round(Number(p.anneaux) || 1) + n))
  const seed = (Math.max(0, Math.round(Number(p.graine) || 0)) * 31 + index * 7919) % 1000003
  return { u_sysCentre: [centres[index][0], centres[index][1]], u_sysRadius: radius, u_sysRings: rings, u_sysSeed: seed }
}

/**
 * Facteur de vitesse de l'anneau k (0 = centre) parmi `rings`, miroir de
 * ringFactor dans le GLSL : la vitesse (°/s) ou les tours (boucle) × ce facteur.
 * - alterné : ±1 ; dégradé : (k + 1) / N, le bord le plus rapide ;
 * - aléatoire : signe et part tirés par anneau (`h0`, `h1` ∈ [0, 1)), entre
 *   1 − écart et 1 ;
 * - courbe : y de la courbe (0..1) à la place de l'anneau, ramené à -1..1.
 */
export function ringFactor(
  mode: 'aleatoire' | 'alterne' | 'degrade' | 'courbe',
  k: number,
  rings: number,
  opts: { h0?: number; h1?: number; ecart?: number; curve?: (x: number) => number } = {},
): number {
  if (mode === 'alterne') return k % 2 === 0 ? 1 : -1
  if (mode === 'degrade') return (k + 1) / rings
  if (mode === 'courbe') {
    const x = rings > 1 ? k / (rings - 1) : 0
    return 2 * Math.min(1, Math.max(0, opts.curve?.(x) ?? 1)) - 1
  }
  const e = Math.min(1, Math.max(0, (opts.ecart ?? 70) / 100))
  return ((opts.h0 ?? 0.5) < 0.5 ? -1 : 1) * (1 - e + e * (opts.h1 ?? 1))
}

/** Vitesse (°/s) de l'anneau k pour les mouvements alterné et dégradé. */
export function ringSpeed(mode: 'alterne' | 'degrade', k: number, rings: number, vitesse: number): number {
  return vitesse * ringFactor(mode, k, rings)
}

// ---------- Mouvement des anneaux (miroir de ringAngle dans le GLSL) ---------

export type Depart = 'ensemble' | 'centre' | 'bord' | 'hasard'

/** Longueur de la boucle (s) : « Durée de boucle », sinon celle du projet ; 0 sans boucle. */
export function loopLength(p: ResolvedParams, duration: number): number {
  if (!p.boucle) return 0
  const own = Number(p.dureeBoucle) || 0
  const L = own > 0 ? own : duration
  return Number.isFinite(L) && L > 0 ? L : 0
}

/**
 * Délai effectif entre deux anneaux : en boucle, tous les départs tiennent
 * dans les trois quarts de la boucle (le dernier anneau a le temps de tourner).
 */
export function effectiveDelay(delay: number, rings: number, loop: number): number {
  const d = Math.max(0, delay)
  if (loop <= 0 || rings <= 1) return d
  return Math.min(d, (0.75 * loop) / (rings - 1))
}

/** Instant de départ (s) de l'anneau k ; `rand` ∈ [0, 1) est son tirage (mode hasard). */
export function ringStart(depart: Depart, k: number, rings: number, delay: number, rand: number): number {
  if (depart === 'centre') return k * delay
  if (depart === 'bord') return (rings - 1 - k) * delay
  if (depart === 'hasard') return rand * (rings - 1) * delay
  return 0
}

/** Tours entiers de l'anneau sur la boucle (« Tours » × son facteur) : au moins un s'il tourne. */
export function loopTurns(tours: number, factor: number): number {
  const want = tours * factor
  const n = Math.floor(want + 0.5)
  return n === 0 && want !== 0 ? Math.sign(want) : n
}

/** Fenêtre (s) où chaque anneau fait ses tours en boucle échelonnée. */
export function loopWindow(loop: number, rings: number, delay: number): number {
  return loop - Math.max(0, rings - 1) * delay
}

/** Adoucissement des départs / arrêts en boucle échelonnée. */
export function ease(x: number): number {
  const t = Math.min(1, Math.max(0, x))
  return t * t * (3 - 2 * t)
}

/**
 * Rotation (°) ajoutée au déphasage de l'anneau au temps t. `rate` : vitesse
 * (°/s) sans boucle, nombre entier de tours (loopTurns) en boucle.
 * - Sans boucle : vitesse × temps depuis son départ (immobile avant).
 * - En boucle : tours entiers sur la boucle ; échelonné, chaque anneau fait
 *   ses tours dans une fenêtre qui commence à son départ et finit avant la
 *   fin de la boucle, puis attend : la fin retombe sur le début.
 */
export function ringTurn(rate: number, t: number, start: number, loop: number, staggered: boolean, window: number): number {
  if (loop <= 0) return rate * (staggered ? Math.max(0, t - start) : t)
  const turns = rate
  const phase = ((t % loop) + loop) % loop
  if (!staggered) return (360 * turns * phase) / loop
  return 360 * turns * ease((phase - start) / Math.max(window, 1e-6))
}

/**
 * Décentrage : centre (px depuis le centre du système) du contour j (1..N,
 * N = bord extérieur). Nul au bord, maximal vers le centre ; deux contours
 * voisins s'écartent de amount × R / N, moins que la largeur d'un anneau
 * (R / N) tant que amount < 1 : les anneaux restent emboîtés.
 */
export function boundaryOffset(j: number, rings: number, radius: number, amount: number, angleDeg: number): Vec2 {
  const a = (angleDeg * Math.PI) / 180
  const m = amount * radius * (1 - j / rings)
  return [m * Math.cos(a), m * Math.sin(a)]
}
