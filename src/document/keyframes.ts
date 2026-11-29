// Images-clés d'un calque, vues comme des pistes : opacité, paramètres
// d'effet, placement d'un média, points de la progression. Déplacer / supprimer une image-clé sur
// une piste ou sur toutes à la fois (losange fusionné de la timeline).

import { isAnimated, removeKeyframe, valueAt } from './animation'
import { updateLayer } from './ops'
import type { Animated, Ease, Layer, ParamSlot, Project } from './types'

const EPS = 1e-4

const PLACEMENT_KEYS = ['x', 'y', 'scale', 'rotation'] as const

/** Piste : `opacity`, `param:<clé>`, `placement:<x|y|scale|rotation>` (calque média), `fade:start`, `fade:end`. */
export interface KeyTrack {
  id: string
  slot: ParamSlot
}

/** Pistes animées du calque (dans l'ordre d'affichage). */
export function animatedTracks(layer: Layer): KeyTrack[] {
  const out: KeyTrack[] = []
  if (isAnimated(layer.opacity)) out.push({ id: 'opacity', slot: layer.opacity as ParamSlot })
  if (layer.kind === 'effect')
    for (const [k, s] of Object.entries(layer.params)) if (isAnimated(s)) out.push({ id: `param:${k}`, slot: s })
  if (layer.kind === 'media')
    for (const k of PLACEMENT_KEYS) {
      const s = layer.placement[k] as ParamSlot
      if (isAnimated(s)) out.push({ id: `placement:${k}`, slot: s })
    }
  if (layer.fade)
    for (const k of ['start', 'end'] as const) {
      const s = layer.fade[k] as ParamSlot
      if (isAnimated(s)) out.push({ id: `fade:${k}`, slot: s })
    }
  return out
}

/** Déplace l'image-clé de `from` à `to` (celle qui était déjà en `to` est remplacée). */
export function moveKeyframe(slot: ParamSlot, from: number, to: number): ParamSlot {
  if (!isAnimated(slot) || Math.abs(from - to) < EPS) return slot
  const moving = slot.keyframes.find((k) => Math.abs(k.t - from) < EPS)
  if (!moving) return slot
  const rest = slot.keyframes.filter((k) => k !== moving && Math.abs(k.t - to) >= EPS)
  return { keyframes: [...rest, { ...moving, t: to }].sort((a, b) => a.t - b.t) }
}

function mapTracks(layer: Layer, ids: string[] | null, fn: (slot: ParamSlot) => ParamSlot): Layer {
  const want = (id: string) => ids === null || ids.includes(id)
  let next: Layer = layer
  if (want('opacity') && isAnimated(layer.opacity)) {
    const s = fn(layer.opacity as ParamSlot)
    next = { ...next, opacity: (isAnimated(s) ? s : Number(s)) as number | Animated<number> }
  }
  if (next.kind === 'effect') {
    const params = { ...next.params }
    let changed = false
    for (const [k, s] of Object.entries(params))
      if (want(`param:${k}`) && isAnimated(s)) {
        params[k] = fn(s)
        changed = true
      }
    if (changed) next = { ...next, params }
  }
  if (next.kind === 'media') {
    const placement = { ...next.placement }
    let changed = false
    for (const k of PLACEMENT_KEYS)
      if (want(`placement:${k}`) && isAnimated(placement[k])) {
        const s = fn(placement[k] as ParamSlot)
        placement[k] = (isAnimated(s) ? s : Number(s)) as number | Animated<number>
        changed = true
      }
    if (changed) next = { ...next, placement }
  }
  if (next.fade) {
    const fade = { ...next.fade }
    for (const k of ['start', 'end'] as const)
      if (want(`fade:${k}`) && isAnimated(fade[k])) fade[k] = fn(fade[k] as ParamSlot) as typeof fade.start
    next = { ...next, fade }
  }
  return next
}

/** Déplace dans le temps les images-clés à `from` (toutes les pistes, ou `ids`). */
export function moveLayerKeyframes(p: Project, layerId: string, from: number, to: number, ids: string[] | null = null): Project {
  return updateLayer(p, layerId, (l) => mapTracks(l, ids, (s) => moveKeyframe(s, from, to)))
}

/** Supprime les images-clés à `t` (toutes les pistes, ou `ids`) ; une piste vidée redevient fixe. */
export function removeLayerKeyframes(p: Project, layerId: string, t: number, ids: string[] | null = null): Project {
  return updateLayer(p, layerId, (l) => mapTracks(l, ids, (s) => removeKeyframe(s, t)))
}

/** Valeur lisible d'une piste à l'instant t (infobulle). */
export function formatTrackValue(slot: ParamSlot, t: number): string {
  const v = valueAt(slot, t)
  if (typeof v === 'number') return String(Math.round(v * 1000) / 1000)
  if (Array.isArray(v) && v.every((x) => typeof x === 'number')) return `(${(v as number[]).map((x) => Math.round(x * 1000) / 1000).join(', ')})`
  if (Array.isArray(v)) return `${v.length} points`
  return String(v)
}

/** Courbe de l'image-clé à l'instant t vers la suivante (toutes les pistes, ou celles de ids). */
export function setLayerKeyEase(p: Project, layerId: string, t: number, ease: Ease | undefined, ids: string[] | null = null): Project {
  return updateLayer(p, layerId, (l) =>
    mapTracks(l, ids, (s) => {
      if (!isAnimated(s)) return s
      return {
        keyframes: s.keyframes.map((k) => {
          if (Math.abs(k.t - t) >= EPS) return k
          const { ease: _old, ...rest } = k
          return ease === undefined ? rest : { ...rest, ease }
        }),
      }
    }),
  )
}

/** Courbe commune des images-clés à l'instant t (null si elles diffèrent). */
export function layerKeyEase(layer: Layer, t: number, ids: string[] | null = null): Ease | undefined | null {
  const eases = animatedTracks(layer)
    .filter((tr) => ids === null || ids.includes(tr.id))
    .map((tr) => (isAnimated(tr.slot) ? tr.slot.keyframes.find((k) => Math.abs(k.t - t) < EPS) : undefined))
    .filter((k) => k !== undefined)
    .map((k) => k.ease)
  if (!eases.length) return undefined
  const first = eases[0]
  return eases.every((e) => JSON.stringify(e) === JSON.stringify(first)) ? first : null
}

// --- Plusieurs images-clés à la fois (sélection de la timeline) ---------------

/** Une image-clé sélectionnée : instant et pistes (null = toutes les pistes du calque à cet instant). */
export interface KeyRef {
  t: number
  ids: string[] | null
}

/** Même image-clé (instant et pistes) ? */
export function sameKey(a: KeyRef, b: KeyRef): boolean {
  return Math.abs(a.t - b.t) < EPS && (a.ids === null ? b.ids === null : b.ids !== null && a.ids.join(',') === b.ids.join(','))
}

/** Ajoute la référence si elle n'y est pas, la retire sinon. */
export function toggleKey(sel: KeyRef[], k: KeyRef): KeyRef[] {
  return sel.some((s) => sameKey(s, k)) ? sel.filter((s) => !sameKey(s, k)) : [...sel, k]
}

/** Applique une courbe à plusieurs images-clés du calque. */
export function setKeysEase(p: Project, layerId: string, keys: KeyRef[], ease: Ease | undefined): Project {
  return keys.reduce((q, k) => setLayerKeyEase(q, layerId, k.t, ease, k.ids), p)
}

/** Courbe commune à plusieurs images-clés (null si elles diffèrent, undefined = linéaire). */
export function keysEase(layer: Layer, keys: KeyRef[]): Ease | undefined | null {
  const eases = keys.map((k) => layerKeyEase(layer, k.t, k.ids))
  if (!eases.length || eases.some((e) => e === null)) return null
  return eases.every((e) => JSON.stringify(e) === JSON.stringify(eases[0])) ? eases[0] : null
}

/**
 * Décale plusieurs images-clés du même écart (borné pour qu'aucune ne sorte de
 * 0..duration). Les plus avancées dans le sens du mouvement passent d'abord :
 * une image-clé en mouvement n'écrase jamais une autre de la sélection.
 */
export function moveKeys(p: Project, layerId: string, keys: KeyRef[], delta: number, duration: number): { project: Project; delta: number } {
  if (!keys.length) return { project: p, delta: 0 }
  const lo = Math.min(...keys.map((k) => k.t))
  const hi = Math.max(...keys.map((k) => k.t))
  const d = Math.max(-lo, Math.min(duration - hi, delta))
  if (Math.abs(d) < EPS) return { project: p, delta: 0 }
  const order = [...keys].sort((a, b) => (d > 0 ? b.t - a.t : a.t - b.t))
  const project = order.reduce((q, k) => moveLayerKeyframes(q, layerId, k.t, k.t + d, k.ids), p)
  return { project, delta: d }
}
