// Opérations pures sur les centres d'un calque « shape-rotate » : paramètre
// `points` (positions uv) et paramètre caché `systemes` (réglages par centre,
// même ordre : { r: facteur du rayon, n: anneaux en plus ou en moins }).

import { isAnimated, valueAt } from '../../document/animation'
import { findLayer, setParam, setParamSlot } from '../../document/ops'
import type { Vec2 } from '../../document/params'
import type { Layer, Project } from '../../document/types'

export const EFFECT_ID = 'shape-rotate'
export const PARAM = 'points'
export const SETTINGS = 'systemes'
/** = maxItems du paramètre `points` de l'effet. */
export const MAX_CENTRES = 8
/** Les centres peuvent sortir de l'image, dans cette limite (uv). */
const LIMIT: [number, number] = [-1, 2]
const R_MIN = 0.05
const R_MAX = 20
const N_MIN = -47
const N_MAX = 47

export interface System {
  r: number
  n: number
}

export const DEFAULT_SYSTEM: System = { r: 1, n: 0 }

export function isShapeRotate(layer: Layer | null | undefined): boolean {
  return !!layer && layer.kind === 'effect' && layer.effectId === EFFECT_ID
}

function isVec2(v: unknown): v is Vec2 {
  return Array.isArray(v) && v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number'
}

/** Centres du calque au temps donné (liste vide si absent ou invalide). */
export function readCentres(layer: Layer | null | undefined, time: number): Vec2[] {
  if (!layer || layer.kind !== 'effect') return []
  const slot = PARAM in layer.params ? layer.params[PARAM] : [[0.5, 0.5]]
  return asPoints(valueAt(slot, time))
}

function toSystem(v: unknown): System {
  const s = (v ?? {}) as Partial<System>
  return {
    r: typeof s.r === 'number' && Number.isFinite(s.r) && s.r > 0 ? s.r : 1,
    n: typeof s.n === 'number' && Number.isFinite(s.n) ? Math.round(s.n) : 0,
  }
}

/** Réglages par centre, complétés jusqu'à `count`. */
export function readSystems(layer: Layer | null | undefined, count: number): System[] {
  const raw = layer && layer.kind === 'effect' ? valueAt(layer.params[SETTINGS], 0) : null
  const arr = Array.isArray(raw) ? raw : []
  return Array.from({ length: count }, (_, i) => toSystem(arr[i]))
}

/** Valeur numérique d'un paramètre du calque au temps donné. */
export function readNumber(layer: Layer | null | undefined, key: string, time: number, fallback: number): number {
  if (!layer || layer.kind !== 'effect' || !(key in layer.params)) return fallback
  const v = Number(valueAt(layer.params[key], time))
  return Number.isFinite(v) ? v : fallback
}

const clampUv = (x: number) => Math.min(LIMIT[1], Math.max(LIMIT[0], x))

export function addCentre(pts: Vec2[], uv: Vec2): Vec2[] {
  return pts.length >= MAX_CENTRES ? pts : [...pts, [clampUv(uv[0]), clampUv(uv[1])]]
}

export function moveCentre(pts: Vec2[], index: number, uv: Vec2): Vec2[] {
  return pts.map((p, i) => (i === index ? [clampUv(uv[0]), clampUv(uv[1])] : p))
}

export function removeAt<T>(list: T[], index: number): T[] {
  return list.filter((_, i) => i !== index)
}

/** Agrandit (factor > 1) ou réduit le rayon d'un système, et ajoute `rings` anneaux. */
export function adjustSystem(s: System, factor: number, rings: number): System {
  return {
    r: Math.min(R_MAX, Math.max(R_MIN, s.r * factor)),
    n: Math.min(N_MAX, Math.max(N_MIN, s.n + Math.round(rings))),
  }
}

/** Indice du centre le plus proche de `screen` à moins de `radius` px, ou -1. */
export function hitCentre(screenPts: [number, number][], screen: [number, number], radius: number): number {
  let best = -1
  let bestD = radius
  screenPts.forEach(([x, y], i) => {
    const d = Math.max(Math.abs(x - screen[0]), Math.abs(y - screen[1]))
    if (d <= bestD) {
      bestD = d
      best = i
    }
  })
  return best
}

/** Écrit les centres ; si le paramètre est animé (◆), l'image-clé au temps courant est créée ou mise à jour. */
export function writeCentres(p: Project, layerId: string, pts: Vec2[], time: number): Project {
  return setParam(p, layerId, PARAM, pts, time)
}

function asPoints(v: unknown): Vec2[] {
  return Array.isArray(v) ? v.filter(isVec2).map((p) => [p[0], p[1]] as Vec2) : []
}

/**
 * Applique `fn` à la liste des centres de CHAQUE image-clé (ou à la valeur
 * statique) : ajouter / supprimer un centre garde des images-clés de même
 * longueur, donc interpolables point par point.
 */
export function editAllCentres(p: Project, layerId: string, fn: (pts: Vec2[]) => Vec2[]): Project {
  const l = findLayer(p.layers, layerId)
  if (!l || l.kind !== 'effect') return p
  const slot = PARAM in l.params ? l.params[PARAM] : [[0.5, 0.5]]
  const next = isAnimated(slot) ? { keyframes: slot.keyframes.map((k) => ({ t: k.t, v: fn(asPoints(k.v)) })) } : fn(asPoints(slot))
  return setParamSlot(p, layerId, PARAM, next)
}

/** Écrit les réglages par centre (jamais animés). */
export function writeSystems(p: Project, layerId: string, systems: System[]): Project {
  return setParamSlot(p, layerId, SETTINGS, systems.map((s) => ({ r: s.r, n: s.n })))
}
