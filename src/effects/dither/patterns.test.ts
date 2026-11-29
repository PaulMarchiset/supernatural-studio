import { describe, expect, it } from 'vitest'
import {
  bayerMatrix,
  bayerTexture,
  blueNoiseTexture,
  diffusionGrid,
  dotPattern,
  dotTexture,
  flatVec3,
  gradientLevels,
  NOISE_SIZE,
  paletteColors,
  sampleGradient,
  TEXELS_PER_DOT,
  voidAndCluster,
} from './patterns'

const isPermutation = (values: ArrayLike<number>, n: number) => {
  const seen = new Uint8Array(n)
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (!Number.isInteger(v) || v < 0 || v >= n || seen[v]) return false
    seen[v] = 1
  }
  return values.length === n
}

describe('Bayer', () => {
  it.each([2, 4, 8, 16])('%i×%i est une permutation des rangs', (n) => {
    expect(isPermutation(bayerMatrix(n).flat(), n * n)).toBe(true)
  })

  it('la grille paire reproduit la matrice moitié (motif fractal)', () => {
    const m8 = bayerMatrix(8)
    const m4 = bayerMatrix(4)
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) expect(m8[y * 2][x * 2]).toBe(m4[y][x])
  })

  it('2×2 classique et seuils centrés', () => {
    expect(bayerMatrix(2)).toEqual([
      [0, 2],
      [3, 1],
    ])
    const t = bayerTexture(2)
    expect([...(t.data as Float32Array)]).toEqual([0.125, 0.625, 0.875, 0.375])
    expect(t.format).toBe('r32f')
  })

  it('refuse une taille non puissance de 2', () => {
    expect(() => bayerMatrix(6)).toThrow()
  })
})

describe('bruit bleu', () => {
  it('rangs : permutation, déterministe', () => {
    const a = voidAndCluster(16)
    expect(isPermutation(a, 256)).toBe(true)
    expect([...voidAndCluster(16)]).toEqual([...a])
  })

  it('chaque bloc 8×8 seuillé à 50 % contient ~32 points (pas d’amas)', () => {
    const tex = blueNoiseTexture()
    const n = NOISE_SIZE
    expect(tex.width).toBe(n)
    const d = tex.data as Float32Array
    for (const level of [0.1, 0.5, 0.9]) {
      for (let by = 0; by < n; by += 8)
        for (let bx = 0; bx < n; bx += 8) {
          let on = 0
          for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) if (d[(by + y) * n + bx + x] < level) on++
          // Bruit blanc : écart type 4 sur 64 → ±8 serait souvent dépassé sur 64 blocs.
          expect(Math.abs(on - 64 * level)).toBeLessThanOrEqual(6)
        }
    }
  })
})

describe('points fractals', () => {
  it('dimensions et couverture croissante avec la luminosité', () => {
    const p = dotPattern(4)
    expect(p.size).toBe(4 * TEXELS_PER_DOT)
    expect(p.layers).toBe(16)
    expect(p.data.length).toBe(p.size * p.size * p.layers)
    for (let b = 1; b < 256; b++) expect(p.ramp[b]).toBeGreaterThanOrEqual(p.ramp[b - 1])
    expect(p.ramp[0]).toBeLessThan(10)
    expect(p.ramp[255]).toBeGreaterThan(245)
    const t = dotTexture(4)
    expect(t.depth).toBe(16)
    expect(t.wrap).toBe('repeat')
  })

  it('le premier point est au coin (0,0) de chaque couche', () => {
    const p = dotPattern(2)
    const s = p.size
    for (let z = 0; z < p.layers; z++) expect(p.data[z * s * s]).toBeGreaterThan(200)
  })
})

describe('couleurs', () => {
  const stops = [
    { pos: 1, color: '#ffffff' },
    { pos: 0, color: '#000000' },
  ]

  it('dégradé : interpolation linéaire, bornes', () => {
    expect(sampleGradient(stops, 0)).toEqual([0, 0, 0])
    expect(sampleGradient(stops, 1)).toEqual([1, 1, 1])
    expect(sampleGradient(stops, 0.5)[0]).toBeCloseTo(0.5)
    expect(sampleGradient([{ pos: 0.5, color: '#ffffff' }], 0.1)).toEqual([1, 1, 1])
  })

  it('niveaux du dégradé', () => {
    const lv = gradientLevels(stops, 3)
    expect(lv).toHaveLength(3)
    expect(lv[1][1]).toBeCloseTo(0.5)
    expect(gradientLevels(stops, 1)).toHaveLength(2)
  })

  it('palette : linéaire + OKLab, tableau plat', () => {
    const { linear, oklab } = paletteColors(['#000000', '#ffffff', '#ff0000'], 2)
    expect(linear).toEqual([
      [0, 0, 0],
      [1, 1, 1],
    ])
    expect(oklab[1][0]).toBeCloseTo(1, 3)
    const flat = flatVec3(linear, 4)
    expect(flat).toHaveLength(12)
    expect(flat.slice(3, 6)).toEqual([1, 1, 1])
    expect(flat.slice(6)).toEqual([0, 0, 0, 0, 0, 0])
  })
})

describe('grille de diffusion', () => {
  it('ne dépend que de l’image pleine résolution', () => {
    expect(diffusionGrid(6000, 4000, 6000, 4000, 4, true)).toEqual([1500, 1000])
    expect(diffusionGrid(6000, 4000, 1500, 1000, 4, false)).toEqual([1500, 1000])
  })

  it('plafonnée en aperçu, pas à l’export', () => {
    expect(diffusionGrid(6000, 4000, 1500, 1000, 1, false)).toEqual([3000, 2000])
    expect(diffusionGrid(6000, 4000, 1500, 1000, 1, true)).toEqual([6000, 4000])
    expect(diffusionGrid(40000, 100, 40000, 100, 1, true)[0]).toBe(16384)
  })
})
