// Pose longue : des paramètres résolus aux échantillons du shader.
//
// Clés renommées en v2 (distances en % de la diagonale au lieu de px) :
// longueur → derive, rayon → boucle, tremble → tremblement ; « trajectoire »
// est remplacé par « style ». Les anciennes clés d'un projet sont ignorées :
// le calque reprend le préréglage Forêt pour la forme du geste et garde ses
// autres réglages (angle, copies, profil, rendu…).

import type { ResolvedParams } from '../contract'
import { buildTaps, PRESETS, type Anchor, type Gesture, type PathSettings, type Profile, type Style, type Tap } from './trajectory'

const num = (p: ResolvedParams, k: string, d = 0) => {
  const v = Number(p[k])
  return Number.isFinite(v) ? v : d
}
const str = <T extends string>(p: ResolvedParams, k: string, d: T): T => (typeof p[k] === 'string' ? (p[k] as T) : d)

function gestureFromParams(p: ResolvedParams): Gesture {
  const style = str<Style>(p, 'style', 'foret')
  if (style !== 'perso') return PRESETS[style] ?? PRESETS.foret
  return {
    drift: num(p, 'derive'),
    ease: num(p, 'elan'),
    bend: num(p, 'courbe'),
    loopRadius: num(p, 'boucle'),
    loopTurns: num(p, 'tours'),
    loopPhase: num(p, 'phase'),
    loopVariation: num(p, 'variation'),
    shake: num(p, 'tremblement'),
    shakeFreq: num(p, 'frequence', 1),
    rotation: num(p, 'rotation'),
    zoom: num(p, 'zoom'),
  }
}

export function settingsFromParams(p: ResolvedParams, time: number): PathSettings {
  return {
    ...gestureFromParams(p),
    angle: num(p, 'angle'),
    intensity: num(p, 'intensite', 100) / 100,
    anchor: str<Anchor>(p, 'ancrage', 'debut'),
    seed: Math.round(num(p, 'graine')),
    evolution: num(p, 'evolution'),
    time,
  }
}

let lastKey = ''
let lastTaps: Tap[] = []

/** Échantillons pour ces réglages ; le temps ne compte que si « Évolution » > 0. Mémorisé (une entrée). */
export function tapsFor(p: ResolvedParams, time: number): Tap[] {
  const s = settingsFromParams(p, num(p, 'evolution') > 0 ? time : 0)
  const copies = num(p, 'copies', 96)
  const profile = str<Profile>(p, 'profil', 'debut')
  const ghost = num(p, 'fantome') / 100
  const key = JSON.stringify([s, copies, profile, ghost])
  if (key !== lastKey) {
    lastKey = key
    lastTaps = buildTaps(s, copies, profile, ghost)
  }
  return lastTaps
}
