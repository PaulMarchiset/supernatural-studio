import { describe, expect, it } from 'vitest'

import type { PassContext } from '../contract'
import effect from './index'
import frag from './warp.frag?raw'
import { EDGE_FRACTION, MAX_DETAIL, longSide, noiseTime, warpUniforms } from './warp'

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

describe('Déformation : uniforms', () => {
  it('tailles en % du grand côté de l’image pleine résolution', () => {
    const u = warpUniforms({ ...defaults(), amount: 5, size: 25 }, ctx())
    expect(longSide(ctx())).toBe(4000)
    expect(u.u_amp).toBeCloseTo(200)
    expect(u.u_cell).toBeCloseTo(1000)
    expect(u.u_edge).toBeCloseTo(EDGE_FRACTION * 4000)
    // Portrait : le grand côté est la hauteur.
    expect(warpUniforms({ ...defaults(), amount: 5 }, ctx({ imageWidth: 1080, imageHeight: 1920 })).u_amp).toBeCloseTo(96)
  })

  it('même champ en aperçu et à l’export (indépendant de la taille de rendu)', () => {
    const p = { ...defaults(), amount: 4, size: 30 }
    const preview = warpUniforms(p, ctx({ pxScale: 0.25, inputWidth: 1000, inputHeight: 500 }))
    const full = warpUniforms(p, ctx({ pxScale: 1, inputWidth: 4000, inputHeight: 2000, exporting: true }))
    expect(preview).toEqual(full)
  })

  it('le bruit avance avec le temps et la vitesse, l’évolution le décale', () => {
    expect(noiseTime(2, 0.5, 0)).toBe(1)
    expect(noiseTime(2, 0, 3)).toBe(3)
    expect(warpUniforms({ ...defaults(), speed: 0.5, evolution: 1 }, ctx({ time: 4 })).u_z).toBeCloseTo(3)
  })

  it('bords libres, axes, détail borné, valeurs invalides', () => {
    expect(warpUniforms({ ...defaults(), pin: false }, ctx()).u_edge).toBe(0)
    expect(warpUniforms({ ...defaults(), horizontal: 100, vertical: 0 }, ctx()).u_axes).toEqual([1, 0])
    expect(warpUniforms({ ...defaults(), detail: 9 }, ctx()).u_octaves).toBe(MAX_DETAIL)
    expect(warpUniforms({ ...defaults(), detail: 0 }, ctx()).u_octaves).toBe(1)
    const bad = warpUniforms({ ...defaults(), amount: Number.NaN, size: -3 }, ctx())
    expect(bad.u_amp).toBe(0)
    expect(bad.u_cell).toBeGreaterThanOrEqual(1)
  })
})

describe('Déformation : shader', () => {
  it('déclare ses uniforms calculés et lit tous les paramètres', () => {
    for (const name of Object.keys(warpUniforms(defaults(), ctx()))) expect(frag).toMatch(new RegExp(`uniform\\s+\\w+\\s+${name}\\b`))
    for (const key of Object.keys(effect.params)) expect(frag).toContain(`u_${key}`)
    // Le prélude du moteur fournit déjà ces déclarations.
    expect(frag).not.toMatch(/#version|precision\s|uniform\s+sampler2D\s+u_input\b|out\s+vec4\s+outColor/)
  })

  it('le champ est borné et nul au bord quand les bords sont fixes', () => {
    expect(frag).toMatch(/clamp\(wp_field\(q\), vec2\(-1\.0\), vec2\(1\.0\)\)/)
    expect(frag).toMatch(/smoothstep\(0\.0, 1\.0, m \/ u_edge\)/)
  })

  it('l’identifiant est celui du dossier, dans la catégorie Déformation', () => {
    expect(effect.id).toBe('warp')
    expect(effect.category).toBe('Déformation')
  })
})
