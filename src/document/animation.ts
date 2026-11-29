// Images-clés. Interpolation : nombres, vecteurs (points), couleurs hex (en
// OKLab) ; les autres types sont en escalier. Chaque image-clé porte la courbe
// (ease.ts) qui mène à la suivante : linéaire par défaut.

import { mixHexOklab } from '../lib/color'
import { easeAt } from './ease'
import type { ParamSchemaMap, ParamValue } from './params'
import type { Animated, Keyframe, ParamSlot } from './types'

export function isAnimated(v: unknown): v is Animated {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && Array.isArray((v as Animated).keyframes)
}

function interpolate(a: ParamValue, b: ParamValue, t: number): ParamValue {
  if (typeof a === 'number' && typeof b === 'number') return a + (b - a) * t
  if (typeof a === 'string' && typeof b === 'string' && a.startsWith('#') && b.startsWith('#')) return mixHexOklab(a, b, Math.min(1, Math.max(0, t)))
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x) => typeof x === 'number'))
    return (a as number[]).map((x, i) => x + ((b as number[])[i] - x) * t)
  // Listes de points (même nombre de points) : chaque point glisse.
  if (Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => Array.isArray(x) && Array.isArray(b[i])))
    return (a as number[][]).map((p, i) => interpolate(p, (b as number[][])[i], t)) as ParamValue
  return t < 1 ? a : b
}

/** Valeur d'un slot au temps `time` (secondes). */
export function valueAt(slot: ParamSlot, time: number): ParamValue {
  if (!isAnimated(slot)) return slot
  const k = slot.keyframes
  if (k.length === 0) return null
  if (time <= k[0].t) return k[0].v
  if (time >= k[k.length - 1].t) return k[k.length - 1].v
  let i = 0
  while (i < k.length - 1 && k[i + 1].t < time) i++
  const a = k[i]
  const b = k[i + 1]
  const u = b.t === a.t ? 1 : (time - a.t) / (b.t - a.t)
  return interpolate(a.v, b.v, easeAt(a.ease, u))
}

/** Résout tous les paramètres d'un calque, en complétant avec les valeurs par défaut du schéma. */
export function resolveParams(
  slots: Record<string, ParamSlot>,
  schema: ParamSchemaMap,
  time: number,
): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const [key, s] of Object.entries(schema)) {
    const slot = key in slots ? slots[key] : s.default
    const v = valueAt(slot, time)
    out[key] = v === null || v === undefined ? s.default : v
  }
  return out
}

const EPS = 1e-4

export function keyframeAt(slot: ParamSlot, time: number): Keyframe | undefined {
  return isAnimated(slot) ? slot.keyframes.find((k) => Math.abs(k.t - time) < EPS) : undefined
}

/** Ajoute ou remplace l'image-clé au temps donné (rend le slot animé si besoin). */
export function setKeyframe(slot: ParamSlot, time: number, value: ParamValue): Animated {
  const old = keyframeAt(slot, time)
  const keys = isAnimated(slot) ? slot.keyframes.filter((k) => Math.abs(k.t - time) >= EPS) : []
  // La courbe de l'image-clé remplacée est conservée.
  keys.push(old?.ease !== undefined ? { t: time, v: value, ease: old.ease } : { t: time, v: value })
  keys.sort((a, b) => a.t - b.t)
  return { keyframes: keys }
}

/** Supprime l'image-clé ; s'il n'en reste aucune, le slot redevient statique. */
export function removeKeyframe(slot: ParamSlot, time: number): ParamSlot {
  if (!isAnimated(slot)) return slot
  const keys = slot.keyframes.filter((k) => Math.abs(k.t - time) >= EPS)
  if (keys.length === 0) return valueAt(slot, time)
  return { keyframes: keys }
}

/** Écrit une valeur : met à jour l'image-clé au temps courant si le slot est animé. */
export function writeSlot(slot: ParamSlot, time: number, value: ParamValue): ParamSlot {
  return isAnimated(slot) ? setKeyframe(slot, time, value) : value
}

export function keyframeTimes(slot: ParamSlot): number[] {
  return isAnimated(slot) ? slot.keyframes.map((k) => k.t) : []
}
