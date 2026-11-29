// Ondulation : calculs JS purs (paramètres dérivés et uniforms). Testés dans
// ripple.test.ts. Le shader (ripple.frag) lit ces tableaux tels quels.
//
// Repère : image en pixels pleine résolution, y vers le bas. La direction
// principale du déplacement d = (cos a, sin a) ; n = (−sin a, cos a) est la
// normale (a = 0 → d horizontal, n vers le bas). Le bruit est échantillonné en
// coordonnées « normalisées » (u / Longueur, v / Finesse) avec u = q·d, v = q·n :
// une cellule de bruit = Longueur px le long de d, Finesse px le long de n.

import type { PassContext, ResolvedParams, UniformValue } from '../contract'

export const MAX_OCTAVES = 6
export const WAVE_COUNT = 6
/** Nombre maximal de prises de flou par sous-échantillon (× 4 sous-échantillons). */
export const MAX_TAPS = 8

export type V2 = [number, number]

const num = (v: unknown, d = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Générateur pseudo-aléatoire 0..1 (mulberry32), stable pour une graine. */
export function rng(seed: number, salt = 0): () => number {
  let a = (Math.imul(Math.round(seed) | 0, 0x9e3779b1) ^ Math.imul(salt | 0, 0x85ebca77)) >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rad = (deg: number) => (deg * Math.PI) / 180

/** Vecteur unitaire d'un angle en degrés, dans le repère image (y vers le bas). */
export function directionVector(angleDeg: number): V2 {
  const a = rad(angleDeg)
  return [Math.cos(a), Math.sin(a)]
}

/**
 * Sens du courant exprimé dans le repère des vagues (composantes le long de d
 * et de n). Unitaire : le bruit avance d'une cellule par seconde d'eau.
 */
export function flowInFrame(flowDeg: number, angleDeg: number): V2 {
  const f = directionVector(flowDeg)
  const d = directionVector(angleDeg)
  const n: V2 = [-d[1], d[0]]
  return [f[0] * d[0] + f[1] * d[1], f[0] * n[0] + f[1] * n[1]]
}

/** Poids des octaves (rugosité^o), normalisés à une somme de 1 ; 0 au-delà de `octaves`. */
export function octaveWeights(octaves: number, roughness: number): Float32Array {
  const n = Math.max(1, Math.min(MAX_OCTAVES, Math.round(octaves)))
  const r = Math.max(0, Math.min(1, roughness))
  const w = new Float32Array(MAX_OCTAVES)
  let sum = 0
  for (let o = 0; o < n; o++) {
    w[o] = r ** o
    sum += w[o]
  }
  for (let o = 0; o < n; o++) w[o] /= sum
  return w
}

/**
 * Par octave o (fréquence 2^o) : vec4(dérive x, dérive y, décalage x, décalage y)
 * en coordonnées de l'octave. Dérive = sens du courant légèrement tourné
 * (sauf l'octave 0) × √(2^o) : les petites vagues vont moins vite en px que les
 * grandes (dispersion de l'eau profonde), ce qui fait évoluer le motif au lieu
 * de le faire glisser d'un bloc. Décalages aléatoires : octaves décorrélées.
 */
export function octaveTable(seed: number, flow: V2): Float32Array {
  const rand = rng(seed, 1)
  const out = new Float32Array(MAX_OCTAVES * 4)
  for (let o = 0; o < MAX_OCTAVES; o++) {
    const a = o === 0 ? 0 : (rand() - 0.5) * 0.9
    const s = Math.sqrt(2 ** o)
    const c = Math.cos(a)
    const si = Math.sin(a)
    out[o * 4] = (flow[0] * c - flow[1] * si) * s
    out[o * 4 + 1] = (flow[0] * si + flow[1] * c) * s
    out[o * 4 + 2] = rand() * 1000
    out[o * 4 + 3] = rand() * 1000
  }
  return out
}

export interface WaveTable {
  /** vec4(kx, ky, phase, 0) : vecteur d'onde en cycles par unité normalisée. */
  k: Float32Array
  /** vec4(poids, pulsation, |k|, 0). Poids normalisés (somme 1). */
  b: Float32Array
}

/**
 * Somme de sinusoïdes : directions à ±50° de la normale (bandes surtout
 * parallèles à d), longueurs d'onde × 0,5 à 2, phases aléatoires. Chaque onde
 * avance dans le sens du courant ; pulsation = 2π·√|k| (dispersion).
 */
export function waveTable(seed: number, flow: V2): WaveTable {
  const rand = rng(seed, 2)
  const k = new Float32Array(WAVE_COUNT * 4)
  const b = new Float32Array(WAVE_COUNT * 4)
  let sum = 0
  for (let i = 0; i < WAVE_COUNT; i++) {
    const a = (rand() - 0.5) * rad(100)
    const m = 2 ** (rand() * 2 - 1)
    const f = 1 / m
    let kx = Math.sin(a) * f
    let ky = Math.cos(a) * f
    if (kx * flow[0] + ky * flow[1] < 0) {
      kx = -kx
      ky = -ky
    }
    k[i * 4] = kx
    k[i * 4 + 1] = ky
    k[i * 4 + 2] = rand() * Math.PI * 2
    b[i * 4] = Math.sqrt(m)
    b[i * 4 + 1] = Math.PI * 2 * Math.sqrt(f)
    b[i * 4 + 2] = f
    sum += b[i * 4]
  }
  for (let i = 0; i < WAVE_COUNT; i++) b[i * 4] /= sum
  return { k, b }
}

/** Prises de flou par sous-échantillon : 4 × taps positions espacées d'environ 1 px de rendu. */
export function blurTaps(blurPx: number, streakPx: number, pxScale: number): number {
  const len = Math.max(0, blurPx, streakPx) * Math.max(0, pxScale)
  return Math.max(1, Math.min(MAX_TAPS, Math.ceil(len / 4)))
}

/** Temps de l'eau : la phase décale le motif sans dépendre de la timeline (images fixes). */
export function waterTime(time: number, speed: number, phase: number): number {
  return time * speed + phase
}

/** Perspective 0..1 → k : les vagues du bas de l'image sont (1 + k) fois plus grandes. */
export function perspectiveK(perspective: number): number {
  return 3 * Math.max(0, Math.min(1, perspective))
}

/** Normalisation du champ vertical (2 octaves au plus). */
export function crossNorm(weights: Float32Array, octaves: number): number {
  const s = weights[0] + (Math.round(octaves) >= 2 ? weights[1] : 0)
  return s > 0 ? 1 / s : 1
}

export function rippleUniforms(p: ResolvedParams, ctx: PassContext): Record<string, UniformValue> {
  const angle = num(p.angle)
  const flow = flowInFrame(num(p.flow, 90), angle)
  const seed = Math.round(num(p.seed, 1))
  const octaves = num(p.octaves, 4)
  const w = octaveWeights(octaves, num(p.roughness, 0.5))
  const waves = waveTable(seed, flow)
  return {
    u_dir: directionVector(angle),
    u_tau: waterTime(ctx.time, num(p.speed, 1), num(p.phase)),
    u_oct: octaveTable(seed, flow),
    u_octW: w,
    u_crossNorm: crossNorm(w, octaves),
    u_waves: waves.k,
    u_wavesB: waves.b,
    u_k: perspectiveK(num(p.perspective)),
    u_taps: blurTaps(num(p.blur), num(p.streaks), ctx.pxScale),
    u_chromaK: Math.max(0, num(p.chroma)) / 100,
  }
}
