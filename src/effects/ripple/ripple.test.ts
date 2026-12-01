import { describe, expect, it } from 'vitest'

import type { PassContext } from '../contract'
import effect from './index'
import frag from './ripple.frag?raw'
import {
  MAX_OCTAVES,
  MAX_TAPS,
  WAVE_COUNT,
  blurTaps,
  crossNorm,
  directionVector,
  flowInFrame,
  octaveTable,
  octaveWeights,
  perspectiveK,
  rippleUniforms,
  rng,
  waterTime,
  waveTable,
} from './ripple'

const ctx = (over: Partial<PassContext> = {}): PassContext => ({
  width: 1000,
  height: 500,
  inputWidth: 1000,
  inputHeight: 500,
  imageWidth: 4000,
  imageHeight: 2000,
  pxScale: 0.25,
  time: 0,
  frame: 0,
  fps: 30, duration: 5,
  iteration: 0,
  exporting: false,
  ...over,
})

const defaults = () => Object.fromEntries(Object.entries(effect.params).map(([k, s]) => [k, s.default]))

describe('rng', () => {
  it('est stable pour une graine et dans 0..1', () => {
    const a = rng(7)
    const b = rng(7)
    for (let i = 0; i < 100; i++) {
      const v = a()
      expect(v).toBe(b())
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }
  })
  it('change avec la graine et le sel', () => {
    expect(rng(1)()).not.toBe(rng(2)())
    expect(rng(1, 1)()).not.toBe(rng(1, 2)())
  })
})

describe('repère', () => {
  it('direction 0° = horizontale, 90° = vers le bas', () => {
    const [x0, y0] = directionVector(0)
    expect(x0).toBeCloseTo(1)
    expect(y0).toBeCloseTo(0)
    const [x1, y1] = directionVector(90)
    expect(x1).toBeCloseTo(0)
    expect(y1).toBeCloseTo(1)
  })
  it('courant exprimé dans le repère des vagues', () => {
    // Vagues horizontales, courant vers le bas → le long de la normale.
    const a = flowInFrame(90, 0)
    expect(a[0]).toBeCloseTo(0)
    expect(a[1]).toBeCloseTo(1)
    // Vagues tournées de 90° : le même courant est le long de d.
    const b = flowInFrame(90, 90)
    expect(b[0]).toBeCloseTo(1)
    expect(b[1]).toBeCloseTo(0)
    const c = flowInFrame(33, -71)
    expect(Math.hypot(c[0], c[1])).toBeCloseTo(1)
  })
})

describe('octaves', () => {
  it('poids normalisés, nuls au-delà du nombre d’octaves', () => {
    const w = octaveWeights(3, 0.5)
    expect(w.length).toBe(MAX_OCTAVES)
    expect(w[0] + w[1] + w[2]).toBeCloseTo(1)
    expect(w[0]).toBeCloseTo(4 / 7)
    expect(w[1]).toBeCloseTo(2 / 7)
    expect(w[3]).toBe(0)
    expect(w[5]).toBe(0)
  })
  it('rugosité 1 = poids égaux ; bornes respectées', () => {
    const w = octaveWeights(4, 1)
    for (let o = 0; o < 4; o++) expect(w[o]).toBeCloseTo(0.25)
    expect(octaveWeights(0, 0.5)[0]).toBeCloseTo(1)
    const big = octaveWeights(99, 0.5)
    expect(big.reduce((s, v) => s + v, 0)).toBeCloseTo(1)
  })
  it('rugosité 0 : seule la première octave', () => {
    const w = octaveWeights(4, 0)
    expect(w[0]).toBeCloseTo(1)
    expect(w[1]).toBe(0)
  })
  it('table : dérive = courant × √(2^o), stable par graine', () => {
    const flow: [number, number] = [0, 1]
    const t = octaveTable(5, flow)
    expect(t.length).toBe(MAX_OCTAVES * 4)
    expect(t[0]).toBeCloseTo(0)
    expect(t[1]).toBeCloseTo(1)
    for (let o = 0; o < MAX_OCTAVES; o++) {
      expect(Math.hypot(t[o * 4], t[o * 4 + 1])).toBeCloseTo(Math.sqrt(2 ** o), 4)
      // Toujours dans le sens du courant (rotation < 90°).
      expect(t[o * 4 + 1]).toBeGreaterThan(0)
      expect(t[o * 4 + 2]).toBeGreaterThanOrEqual(0)
      expect(t[o * 4 + 3]).toBeLessThan(1000)
    }
    expect(Array.from(octaveTable(5, flow))).toEqual(Array.from(t))
    expect(Array.from(octaveTable(6, flow))).not.toEqual(Array.from(t))
  })
  it('normalisation du champ vertical', () => {
    const w = octaveWeights(4, 0.5)
    expect(crossNorm(w, 4)).toBeCloseTo(1 / (w[0] + w[1]))
    expect(crossNorm(octaveWeights(1, 0.5), 1)).toBeCloseTo(1)
  })
})

describe('vagues', () => {
  it('poids somme 1, longueurs d’onde × 0,5..2, avancent dans le sens du courant', () => {
    const flow: [number, number] = [0.3, 0.954]
    const { k, b } = waveTable(3, flow)
    expect(k.length).toBe(WAVE_COUNT * 4)
    let sum = 0
    for (let i = 0; i < WAVE_COUNT; i++) {
      const f = Math.hypot(k[i * 4], k[i * 4 + 1])
      expect(f).toBeGreaterThanOrEqual(0.5 - 1e-6)
      expect(f).toBeLessThanOrEqual(2 + 1e-6)
      expect(b[i * 4 + 2]).toBeCloseTo(f, 5)
      expect(b[i * 4 + 1]).toBeCloseTo(2 * Math.PI * Math.sqrt(f), 4)
      expect(k[i * 4] * flow[0] + k[i * 4 + 1] * flow[1]).toBeGreaterThanOrEqual(0)
      // Bandes surtout parallèles à d : |ky| domine (±50° autour de la normale).
      expect(Math.abs(k[i * 4 + 1]) / f).toBeGreaterThan(Math.cos((50 * Math.PI) / 180) - 1e-6)
      sum += b[i * 4]
    }
    expect(sum).toBeCloseTo(1)
  })
  it('stable par graine', () => {
    const flow: [number, number] = [0, 1]
    expect(Array.from(waveTable(9, flow).k)).toEqual(Array.from(waveTable(9, flow).k))
    expect(Array.from(waveTable(9, flow).k)).not.toEqual(Array.from(waveTable(10, flow).k))
  })
})

describe('dérivés', () => {
  it('prises de flou : 1 sans flou, ~1 px de rendu entre 4 × taps positions, plafonné', () => {
    expect(blurTaps(0, 0, 1)).toBe(1)
    expect(blurTaps(4, 0, 1)).toBe(1)
    expect(blurTaps(16, 0, 1)).toBe(4)
    expect(blurTaps(0, 16, 1)).toBe(4)
    expect(blurTaps(16, 0, 0.25)).toBe(1)
    expect(blurTaps(1000, 0, 1)).toBe(MAX_TAPS)
    expect(blurTaps(-5, -5, 1)).toBe(1)
  })
  it('temps de l’eau et perspective', () => {
    expect(waterTime(2, 1.5, 0.25)).toBeCloseTo(3.25)
    expect(waterTime(10, 0, 4)).toBe(4)
    expect(perspectiveK(0)).toBe(0)
    expect(perspectiveK(1)).toBe(3)
    expect(perspectiveK(7)).toBe(3)
  })
})

describe('uniforms', () => {
  it('valeurs calculées depuis les réglages par défaut', () => {
    const u = rippleUniforms(defaults(), ctx({ time: 2 }))
    expect(u.u_tau).toBeCloseTo(2)
    expect((u.u_dir as number[])[0]).toBeCloseTo(1)
    expect((u.u_oct as Float32Array).length).toBe(MAX_OCTAVES * 4)
    expect((u.u_octW as Float32Array).length).toBe(MAX_OCTAVES)
    expect((u.u_waves as Float32Array).length).toBe(WAVE_COUNT * 4)
    expect((u.u_wavesB as Float32Array).length).toBe(WAVE_COUNT * 4)
    expect(u.u_k).toBeCloseTo(1.5)
    expect(u.u_taps).toBe(1)
    expect(u.u_chromaK).toBe(0)
  })
  it('la phase fixe le motif sans dépendre du temps quand la vitesse est nulle', () => {
    const p = { ...defaults(), speed: 0, phase: 3 }
    expect(rippleUniforms(p, ctx({ time: 0 })).u_tau).toBe(3)
    expect(rippleUniforms(p, ctx({ time: 9 })).u_tau).toBe(3)
  })
  it('valeurs manquantes ou invalides : pas de NaN', () => {
    const u = rippleUniforms({}, ctx())
    for (const v of Object.values(u)) {
      const arr = typeof v === 'number' ? [v] : Array.from(v as ArrayLike<number>)
      for (const x of arr) expect(Number.isFinite(x)).toBe(true)
    }
  })
})

describe('shader', () => {
  it('déclare chaque uniform calculé', () => {
    const u = rippleUniforms(defaults(), ctx())
    for (const name of Object.keys(u)) expect(frag).toMatch(new RegExp(`uniform\\s+\\w+\\s+${name}\\b`))
  })
  it('utilise chaque paramètre et ne redéclare pas le prélude', () => {
    for (const key of Object.keys(effect.params)) expect(frag).toContain(`u_${key}`)
    expect(frag).not.toMatch(/#version|precision\s|uniform\s+sampler2D\s+u_input\b|out\s+vec4\s+outColor/)
  })
  it('effet déclaré dans Déformation', () => {
    expect(effect.id).toBe('ripple')
    expect(effect.category).toBe('Déformation')
    expect(effect.name).toBe('Ondulation')
  })
})
