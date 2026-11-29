// Motifs de tramage construits en JS : matrices de Bayer, bruit bleu
// (void-and-cluster d'Ulichney), texture 3D de points fractals (Dither3D),
// échantillonnage du dégradé et taille de la grille de diffusion d'erreur.
// Fonctions pures, testées dans patterns.test.ts.

import { hexToLinear, linearToOklab, type RGB } from '../../lib/color'
import type { GradientStop, TextureData } from '../contract'

// --- Bayer --------------------------------------------------------------------

/**
 * Matrice de Bayer n×n (n puissance de 2), rangs 0..n²-1. Le premier quart
 * des rangs occupe la grille paire et reproduit la matrice n/2 : c'est ce qui
 * rend le motif fractal (utilisé aussi par les points Dither3D).
 */
export function bayerMatrix(n: number): number[][] {
  if (n <= 1) return [[0]]
  if (n & (n - 1)) throw new Error(`taille de Bayer non puissance de 2 : ${n}`)
  const half = bayerMatrix(n / 2)
  const base = [
    [0, 2],
    [3, 1],
  ]
  const q = (n / 2) ** 2
  return Array.from({ length: n }, (_, y) => Array.from({ length: n }, (_, x) => q * base[y % 2][x % 2] + half[y >> 1][x >> 1]))
}

/** Seuils (rang + 0,5) / n², r32f n×n, à lire avec texelFetch. */
export function bayerTexture(n: number): TextureData {
  const m = bayerMatrix(n)
  const data = new Float32Array(n * n)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) data[y * n + x] = (m[y][x] + 0.5) / (n * n)
  return { width: n, height: n, format: 'r32f', data, filter: 'nearest', wrap: 'repeat' }
}

// --- Bruit bleu (void-and-cluster) --------------------------------------------

function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * Rangs 0..size²-1 d'un motif de bruit bleu torique (Ulichney 1993) :
 * motif initial relaxé, puis retrait des amas les plus serrés (phase 1),
 * remplissage des plus grands vides jusqu'à la moitié (phase 2), puis des amas
 * de zéros les plus serrés (phase 3). Déterministe pour une graine donnée.
 */
export function voidAndCluster(size: number, sigma = 1.5, seed = 1): Uint32Array {
  const N = size * size
  // Noyau gaussien torique, indexé par le décalage (dy * size + dx).
  const K = new Float64Array(N)
  for (let y = 0; y < size; y++) {
    const dy = Math.min(y, size - y)
    for (let x = 0; x < size; x++) {
      const dx = Math.min(x, size - x)
      K[y * size + x] = Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma))
    }
  }
  const bits = new Uint8Array(N)
  const energy = new Float64Array(N)
  const splat = (p: number, sign: number) => {
    const px = p % size
    const py = (p - px) / size
    for (let y = 0; y < size; y++) {
      const krow = ((y - py + size) % size) * size
      const row = y * size
      for (let x = 0; x < size; x++) {
        let kx = x - px
        if (kx < 0) kx += size
        energy[row + x] += sign * K[krow + kx]
      }
    }
  }
  /** Plus forte énergie parmi les pixels valant `bit`. */
  const argmax = (bit: number) => {
    let best = -Infinity
    let at = -1
    for (let i = 0; i < N; i++) {
      if (bits[i] === bit && energy[i] > best) {
        best = energy[i]
        at = i
      }
    }
    return at
  }
  /** Plus faible énergie parmi les pixels valant `bit`. */
  const argmin = (bit: number) => {
    let best = Infinity
    let at = -1
    for (let i = 0; i < N; i++) {
      if (bits[i] === bit && energy[i] < best) {
        best = energy[i]
        at = i
      }
    }
    return at
  }

  const rnd = mulberry32(seed)
  const initial = Math.max(1, Math.floor(N / 10))
  for (let placed = 0; placed < initial; ) {
    const p = Math.floor(rnd() * N)
    if (bits[p]) continue
    bits[p] = 1
    splat(p, 1)
    placed++
  }
  // Relaxation : déplacer l'amas le plus serré vers le plus grand vide.
  for (let guard = 0; guard < N; guard++) {
    const c = argmax(1)
    bits[c] = 0
    splat(c, -1)
    const v = argmin(0)
    bits[v] = 1
    splat(v, 1)
    if (v === c) break
  }
  const proto = bits.slice()
  const protoEnergy = energy.slice()
  const rank = new Uint32Array(N)

  for (let r = initial - 1; r >= 0; r--) {
    const c = argmax(1)
    bits[c] = 0
    splat(c, -1)
    rank[c] = r
  }
  bits.set(proto)
  energy.set(protoEnergy)
  const half = Math.floor(N / 2)
  for (let r = initial; r < half; r++) {
    const v = argmin(0)
    bits[v] = 1
    splat(v, 1)
    rank[v] = r
  }
  // Phase 3 : l'énergie mesure maintenant les zéros (minoritaires).
  energy.fill(0)
  for (let i = 0; i < N; i++) if (!bits[i]) splat(i, 1)
  for (let r = half; r < N; r++) {
    const c = argmax(0)
    bits[c] = 1
    splat(c, -1)
    rank[c] = r
  }
  return rank
}

export const NOISE_SIZE = 64

let noiseCache: TextureData | null = null

/** Bruit bleu 64×64 : seuils (rang + 0,5) / 64², r32f, construit une seule fois. */
export function blueNoiseTexture(): TextureData {
  if (noiseCache) return noiseCache
  const n = NOISE_SIZE
  const rank = voidAndCluster(n)
  const data = new Float32Array(n * n)
  for (let i = 0; i < n * n; i++) data[i] = (rank[i] + 0.5) / (n * n)
  noiseCache = { width: n, height: n, format: 'r32f', data, filter: 'nearest', wrap: 'repeat' }
  return noiseCache
}

// --- Points fractals (Dither3D) -------------------------------------------------
// D'après Dither3D de Rune Skovbo Johansen, via sinking-into-dither/src/dither.js.

/** Texels par point dans la texture 3D (le shader en dépend). */
export const TEXELS_PER_DOT = 16

export interface DotPattern {
  /** Côté d'une couche (= dotsPerSide × TEXELS_PER_DOT). */
  size: number
  /** Nombre de couches (= dotsPerSide²) : la couche z contient z + 1 points. */
  layers: number
  /** r8, size × size × layers. */
  data: Uint8Array
  /** Luminosité (0..255) → seuil, 256 valeurs r8. */
  ramp: Uint8Array
}

const dotCache = new Map<number, DotPattern>()

/**
 * Couches de points de plus en plus nombreux (et de plus en plus petits pour
 * garder la même couverture), centrés sur les coins de texels pour que le
 * quart des points d'une couche coïncide avec la couche pleine du niveau
 * suivant, deux fois plus grand. Chaque texel vaut 1 au centre d'un point et
 * décroît jusqu'à 0 à son rayon.
 */
export function dotPattern(dotsPerSide: number): DotPattern {
  const cached = dotCache.get(dotsPerSide)
  if (cached) return cached
  const n = dotsPerSide
  const T = TEXELS_PER_DOT
  const size = n * T
  const layers = n * n
  const m = bayerMatrix(n)
  const dots: [number, number][] = []
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) dots[m[y][x]] = [x * T, y * T]

  const data = new Uint8Array(size * size * layers)
  const best = new Float32Array(size * size)
  const baseRadius = T * 0.75
  for (let z = 0; z < layers; z++) {
    const count = z + 1
    const radius = baseRadius * Math.sqrt(layers / count)
    best.fill(0)
    for (let d = 0; d < count; d++) {
      const [cx, cy] = dots[d]
      // Toutes les copies périodiques à portée : le max garde la plus proche.
      for (let y = Math.floor(cy - radius); y <= Math.ceil(cy + radius); y++) {
        const dy = y + 0.5 - cy
        const row = (((y % size) + size) % size) * size
        for (let x = Math.floor(cx - radius); x <= Math.ceil(cx + radius); x++) {
          const v = 1 - Math.hypot(x + 0.5 - cx, dy) / radius
          if (v <= 0) continue
          const i = row + (((x % size) + size) % size)
          if (v > best[i]) best[i] = v
        }
      }
    }
    const off = z * size * size
    for (let i = 0; i < size * size; i++) data[off + i] = Math.round(best[i] * 255)
  }

  // Rampe de luminosité : pour chaque luminosité, le seuil qui laisse passer
  // exactement cette fraction des texels, mesurée sur les couches utilisées.
  const used = data.subarray((layers / 4 - 1) * size * size)
  const sorted = Uint8Array.from(used).sort()
  const ramp = new Uint8Array(256)
  for (let b = 0; b < 256; b++) {
    const i = Math.min(sorted.length - 1, Math.floor((1 - b / 255) * (sorted.length - 1)))
    ramp[b] = 255 - sorted[i]
  }
  const out = { size, layers, data, ramp }
  dotCache.set(dotsPerSide, out)
  return out
}

export function dotTexture(dotsPerSide: number): TextureData {
  const p = dotPattern(dotsPerSide)
  return { width: p.size, height: p.size, depth: p.layers, format: 'r8', data: p.data, filter: 'linear', wrap: 'repeat' }
}

export function rampTexture(dotsPerSide: number): TextureData {
  return { width: 256, height: 1, format: 'r8', data: dotPattern(dotsPerSide).ramp, filter: 'linear', wrap: 'clamp' }
}

// --- Couleurs -------------------------------------------------------------------

/** Couleur linéaire du dégradé en t, comme la LUT du moteur (interpolation linéaire). */
export function sampleGradient(stops: GradientStop[], t: number): RGB {
  const lin = [...stops].sort((a, b) => a.pos - b.pos).map((s) => ({ pos: s.pos, c: hexToLinear(s.color) }))
  if (!lin.length) return [t, t, t]
  if (t >= lin[lin.length - 1].pos) return lin[lin.length - 1].c
  for (let k = 0; k < lin.length - 1; k++) {
    const a = lin[k]
    const b = lin[k + 1]
    if (t >= a.pos && t <= b.pos) {
      const u = b.pos === a.pos ? 0 : (t - a.pos) / (b.pos - a.pos)
      return a.c.map((v, j) => v + (b.c[j] - v) * u) as RGB
    }
  }
  return lin[0].c
}

/** Les `levels` teintes du dégradé entre lesquelles on trame (t = k / (levels - 1)). */
export function gradientLevels(stops: GradientStop[], levels: number): RGB[] {
  const n = Math.max(2, Math.round(levels))
  return Array.from({ length: n }, (_, k) => sampleGradient(stops, k / (n - 1)))
}

/** Palette hex → couleurs linéaires et OKLab, tronquée à `max`. */
export function paletteColors(hex: string[], max: number): { linear: RGB[]; oklab: RGB[] } {
  const linear = (hex ?? []).slice(0, max).map(hexToLinear)
  return { linear, oklab: linear.map(linearToOklab) }
}

/** Tableau plat de `max` vec3 (zéros au-delà), pour un uniform vec3[max]. */
export function flatVec3(list: RGB[], max: number): number[] {
  const out = new Array(max * 3).fill(0)
  list.slice(0, max).forEach((c, i) => ((out[i * 3] = c[0]), (out[i * 3 + 1] = c[1]), (out[i * 3 + 2] = c[2])))
  return out
}

// --- Diffusion d'erreur -----------------------------------------------------------

/** Côté maximal d'une texture (WebGL2 sur iGPU Intel : 16384). */
const MAX_GRID_SIDE = 16384
/** En aperçu, la grille ne dépasse pas ce multiple de la taille de rendu. */
const PREVIEW_OVERSAMPLE = 2

/**
 * Taille de la grille de diffusion : un « pixel » de tramage fait `size`
 * pixels image, donc la grille ne dépend que de l'image pleine résolution
 * (identique en aperçu et à l'export). En aperçu, elle est plafonnée à
 * 2× la taille de rendu pour rester interactive.
 */
export function diffusionGrid(
  imageW: number,
  imageH: number,
  renderW: number,
  renderH: number,
  size: number,
  exporting: boolean,
): [number, number] {
  const s = Math.max(size, 1e-3)
  const gw = Math.max(1, Math.round(imageW / s))
  const gh = Math.max(1, Math.round(imageH / s))
  let k = Math.min(1, MAX_GRID_SIDE / gw, MAX_GRID_SIDE / gh)
  if (!exporting) k = Math.min(k, (PREVIEW_OVERSAMPLE * renderW) / gw, (PREVIEW_OVERSAMPLE * renderH) / gh)
  return [Math.max(1, Math.round(gw * k)), Math.max(1, Math.round(gh * k))]
}
