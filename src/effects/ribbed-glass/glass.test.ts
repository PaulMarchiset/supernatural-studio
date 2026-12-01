import { describe, expect, it } from 'vitest'

import {
  band,
  bandCoord,
  blurOffsets,
  blurTaps,
  BLUR_MAX_TAPS,
  DIRECTIONS,
  displacementAt,
  edgeBlend,
  geometry,
  highlightAt,
  LENS_K,
  profile,
  PROFILES,
  shadeAt,
  type GeometryInput,
} from './glass'
import def from './index'
import frag from './ribbed-glass.frag?raw'

const SAW = 0
const TRI = 1
const SINE = 2
const LENS = 3

const base: GeometryInput = { width: 40, angle: 0, phase: 0, speed: 0, amount: 100, direction: 0, alternate: false, profile: SAW }
// Image 400×200 rendue à l'échelle 1 : centre (200, 100), bandes de 40 px.
const geo = (over: Partial<GeometryInput> = {}, pxScale = 1, time = 0) => geometry({ ...base, ...over }, 400 * pxScale, 200 * pxScale, pxScale, time)

describe('verre cannelé : profils', () => {
  it('dent de scie : noir → blanc, -1 → 1', () => {
    expect(profile(SAW, 0)).toBe(-1)
    expect(profile(SAW, 0.5)).toBe(0)
    expect(profile(SAW, 1)).toBe(1)
    expect(profile(SAW, 0.25)).toBeCloseTo(-0.5)
  })
  it('triangle : -1 aux bords, 1 au centre, symétrique', () => {
    expect(profile(TRI, 0)).toBe(-1)
    expect(profile(TRI, 1)).toBe(-1)
    expect(profile(TRI, 0.5)).toBe(1)
    expect(profile(TRI, 0.2)).toBeCloseTo(profile(TRI, 0.8))
  })
  it('sinus : continu d’une bande à l’autre', () => {
    expect(profile(SINE, 0)).toBeCloseTo(-1)
    expect(profile(SINE, 1)).toBeCloseTo(-1)
    expect(profile(SINE, 0.5)).toBeCloseTo(1)
    expect(profile(SINE, 0.25)).toBeCloseTo(0)
  })
  it('lentille : impaire, ±1 aux bords, pente plus forte au bord qu’au centre', () => {
    expect(profile(LENS, 0)).toBeCloseTo(-1)
    expect(profile(LENS, 1)).toBeCloseTo(1)
    expect(profile(LENS, 0.5)).toBeCloseTo(0)
    expect(profile(LENS, 0.3)).toBeCloseTo(-profile(LENS, 0.7))
    const h = 1e-3
    const slopeCenter = (profile(LENS, 0.5 + h) - profile(LENS, 0.5 - h)) / (2 * h)
    const slopeEdge = (profile(LENS, 0.99) - profile(LENS, 0.99 - 2 * h)) / (2 * h)
    expect(slopeCenter).toBeCloseTo(2 * Math.sqrt(1 - LENS_K), 3)
    expect(slopeEdge).toBeGreaterThan(5 * slopeCenter)
  })
  it('borné à [-1, 1] et f borné hors de la bande', () => {
    for (const k of [SAW, TRI, SINE, LENS]) {
      for (let f = -0.5; f <= 1.5; f += 0.01) {
        const v = profile(k, f)
        expect(Number.isFinite(v)).toBe(true)
        expect(Math.abs(v)).toBeLessThanOrEqual(1 + 1e-9)
      }
      expect(profile(k, -3)).toBe(profile(k, 0))
      expect(profile(k, 7)).toBe(profile(k, 1))
    }
  })
})

describe('verre cannelé : bandes', () => {
  it('angle 0 : bandes horizontales empilées verticalement depuis le centre', () => {
    const g = geo()
    expect(g.t[0]).toBeCloseTo(1)
    expect(g.n[1]).toBeCloseTo(1)
    expect(bandCoord(g, 0, 100)).toBeCloseTo(0)
    expect(bandCoord(g, 399, 100)).toBeCloseTo(0) // le long d'une bande : constant
    expect(band(bandCoord(g, 200, 130))).toEqual({ k: 0, f: 0.75 })
    expect(band(bandCoord(g, 200, 90)).k).toBe(-1)
  })
  it('angle 90 : bandes verticales', () => {
    const g = geo({ angle: 90 })
    expect(bandCoord(g, 200, 0)).toBeCloseTo(bandCoord(g, 200, 199))
    expect(bandCoord(g, 240, 100)).toBeCloseTo(-1)
  })
  it('décalage et défilement font glisser le motif', () => {
    expect(bandCoord(geo({ phase: 0.25 }), 200, 100)).toBeCloseTo(0.25)
    expect(bandCoord(geo({ speed: 2 }, 1, 1.5), 200, 100)).toBeCloseTo(3)
    // une bande entière de décalage = motif identique
    const a = displacementAt(geo(), 123, 77)
    const b = displacementAt(geo({ phase: 1 }), 123, 77)
    expect(b[0]).toBeCloseTo(a[0])
  })
  it('aperçu = export : même déplacement relatif à toute échelle', () => {
    for (const [x, y] of [
      [10, 10],
      [200, 133],
      [390, 190],
    ]) {
      const full = displacementAt(geo({ angle: 17 }), x + 0.5, y + 0.5)
      const prev = displacementAt(geo({ angle: 17 }, 0.25), (x + 0.5) * 0.25, (y + 0.5) * 0.25)
      expect(prev[0]).toBeCloseTo(full[0] * 0.25)
      expect(prev[1]).toBeCloseTo(full[1] * 0.25)
    }
  })
})

describe('verre cannelé : déplacement', () => {
  it('le long des bandes (affiche) : décalage latéral linéaire dans la bande', () => {
    const g = geo()
    expect(displacementAt(g, 50, 100)[0]).toBeCloseTo(-100)
    const [dx, dy] = displacementAt(g, 50, 130)
    expect(dx).toBeCloseTo(50)
    expect(dy).toBeCloseTo(0)
  })
  it('en travers : décalage selon la normale', () => {
    const [dx, dy] = displacementAt(geo({ direction: 1 }), 50, 130)
    expect(dx).toBeCloseTo(0)
    expect(dy).toBeCloseTo(50)
  })
  it('alterner inverse une bande sur deux, aussi pour les bandes négatives', () => {
    const g = geo({ alternate: true })
    expect(displacementAt(g, 50, 130)[0]).toBeCloseTo(50) // k = 0
    expect(displacementAt(g, 50, 170)[0]).toBeCloseTo(-50) // k = 1
    expect(displacementAt(g, 50, 90)[0]).toBeCloseTo(-50) // k = -1, f = 0,75
    expect(displacementAt(g, 50, 50)[0]).toBeCloseTo(50) // k = -2
  })
  it('force en px image × pxScale', () => {
    expect(geo({ amount: 80 }, 0.5).amountPx).toBe(40)
    expect(geo({ width: 1 }, 0.25).bandPx).toBe(1) // jamais < 1 px
  })
  it('les enums suivent l’ordre des constantes du shader', () => {
    expect(PROFILES.map((o) => o.value)).toEqual(['sawtooth', 'triangle', 'sine', 'lens'])
    expect(DIRECTIONS.map((o) => o.value)).toEqual(['along', 'across'])
    expect(frag).toContain('u_profile == 1) return 1.0 - 2.0 * abs(x)')
    expect(frag).toContain('u_profile == 3)')
    expect(frag).toContain(`LENS_K = ${LENS_K}`)
  })
})

describe('verre cannelé : anticrénelage, reflet, ombre', () => {
  it('pixel au cœur de la bande : pas de mélange', () => {
    expect(edgeBlend(geo(), 0, 0.5).own).toBe(1)
  })
  it('pixel à cheval sur la frontière : moitié / moitié avec la bonne voisine', () => {
    const g = geo()
    expect(edgeBlend(g, 3, 0)).toEqual({ own: 0.5, k2: 2, f2: 1 })
    const hi = edgeBlend(g, 3, 1 - 0.25 / 40) // un quart de pixel avant la fin
    expect(hi.own).toBeCloseTo(0.75)
    expect(hi.k2).toBe(4)
    expect(hi.f2).toBe(0)
  })
  it('bandes obliques : emprise du pixel plus large', () => {
    const f = 0.6 / 40
    expect(edgeBlend(geo(), 0, f).own).toBe(1)
    expect(edgeBlend(geo({ angle: 45 }), 0, f).own).toBeLessThan(1)
  })
  it('reflet : au début de la bande (dent de scie), aux deux bords sinon', () => {
    const saw = geo()
    expect(highlightAt(saw, 0, 3)).toBe(1)
    expect(highlightAt(saw, 1, 3)).toBe(0)
    expect(highlightAt(saw, 0.5, 3)).toBe(0)
    const lens = geo({ profile: LENS })
    expect(highlightAt(lens, 1, 3)).toBe(1)
    expect(highlightAt(lens, 0.5, 3)).toBe(0)
    expect(highlightAt(saw, 1.5 / 40, 3)).toBeCloseTo(0.5) // smoothstep(0, 3, 1.5)
  })
  it('ombre : vers la fin (dent de scie), vers les bords sinon', () => {
    expect(shadeAt(geo(), 0, 0.5)).toBe(1)
    expect(shadeAt(geo(), 1, 0.5)).toBe(0.5)
    expect(shadeAt(geo({ profile: SINE }), 0.5, 0.5)).toBe(1)
    expect(shadeAt(geo({ profile: SINE }), 0, 0.5)).toBe(0.5)
  })
})

describe('verre cannelé : flou', () => {
  it('deux passes de N taps = boîte de N² taps couvrant la longueur', () => {
    const { taps, steps } = blurTaps(100)
    expect(taps).toBe(10)
    const a = blurOffsets(taps, steps[0])
    const b = blurOffsets(taps, steps[1])
    const all = a.flatMap((x) => b.map((y) => x + y)).sort((p, q) => p - q)
    expect(all).toHaveLength(100)
    for (let i = 1; i < all.length; i++) expect(all[i] - all[i - 1]).toBeCloseTo(1) // pas régulier L/N²
    expect(all[all.length - 1] - all[0]).toBeCloseTo(99)
    expect(all[0] + all[all.length - 1]).toBeCloseTo(0) // centré
  })
  it('nombre de taps borné', () => {
    expect(blurTaps(0).taps).toBe(1)
    expect(blurTaps(0.3).taps).toBe(1)
    expect(blurTaps(1e6).taps).toBe(BLUR_MAX_TAPS)
  })
})

describe('verre cannelé : définition', () => {
  it('catégorie Déformation, deux passes, flou sauté à 0', () => {
    expect(def.id).toBe('ribbed-glass')
    expect(def.category).toBe('Déformation')
    expect(def.passes).toHaveLength(2)
    const blur = def.passes[0]
    const ctx = { width: 400, height: 200, inputWidth: 400, inputHeight: 200, imageWidth: 400, imageHeight: 200, pxScale: 1, time: 0, frame: 0, fps: 30, duration: 5, iteration: 0, exporting: false }
    const p = Object.fromEntries(Object.entries(def.params).map(([k, s]) => [k, s.default]))
    expect(blur.enabled?.(p, ctx)).toBe(false)
    expect(blur.enabled?.({ ...p, blur: 10 }, ctx)).toBe(true)
  })
})
