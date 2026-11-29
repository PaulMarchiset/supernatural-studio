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
 * Vitesse (°/s) de l'anneau k (0 = centre) parmi `rings`, miroir du GLSL
 * pour les mouvements déterministes : alterné (±) et dégradé (le bord le plus rapide).
 */
export function ringSpeed(mode: 'alterne' | 'degrade', k: number, rings: number, vitesse: number): number {
  if (mode === 'alterne') return k % 2 === 0 ? vitesse : -vitesse
  return (vitesse * (k + 1)) / rings
}
