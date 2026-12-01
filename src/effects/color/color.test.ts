import { describe, expect, it } from 'vitest'

import { paramDeclarations } from '../../engine/prelude'
import type { PassContext } from '../contract'
import { colorUniforms, hueDelta, RANGES, rangeSpans, rangeWeights } from './color'
import frag from './color.frag?raw'
import effect from './index'

const ctx = { width: 100, height: 100, inputWidth: 100, inputHeight: 100, imageWidth: 100, imageHeight: 100, pxScale: 1, time: 0, frame: 0, fps: 30, duration: 5, iteration: 0, exporting: false } as PassContext
const defaults = () => Object.fromEntries(Object.entries(effect.params).map(([k, s]) => [k, structuredClone(s.default)]))

describe('Couleur : gammes de teintes', () => {
  it('écart de teinte signé, par le plus court chemin', () => {
    expect(hueDelta(350, 10)).toBe(20)
    expect(hueDelta(10, 350)).toBe(-20)
    expect(hueDelta(0, 180)).toBe(-180)
  })

  it('chaque gamme vaut 1 sur sa teinte, et les poids font toujours 1', () => {
    RANGES.forEach((r, i) => expect(rangeWeights(r.hue)[i]).toBeCloseTo(1))
    for (let h = 0; h < 360; h += 7) expect(rangeWeights(h).reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    // Entre Rouges et Jaunes : seulement ces deux-là.
    const w = rangeWeights(70)
    expect(w[0] + w[1]).toBeCloseTo(1)
    expect(w.slice(2).every((x) => x === 0)).toBe(true)
  })

  it('largeurs vers les voisines', () => {
    const { prev, next } = rangeSpans()
    expect(next[0]).toBe(81)
    expect(prev[0]).toBe(61)
    expect(next[5]).toBe(prev[0])
  })
})

describe('Couleur : uniforms', () => {
  it('réglages par défaut : rien d’actif', () => {
    const u = colorUniforms(defaults(), ctx)
    expect(u.u_useHsl).toBe(false)
    expect(u.u_useRanges).toBe(false)
    expect(u.u_useCurves).toBe(false)
    expect(u.u_rangeShift).toHaveLength(18)
  })

  it('une gamme, une courbe ou la saturation activent leur étape', () => {
    const u = colorUniforms({ ...defaults(), satBlues: 50, hueBlues: -10 }, ctx)
    expect(u.u_useRanges).toBe(true)
    expect(u.u_useHsl).toBe(true)
    expect((u.u_rangeShift as number[]).slice(12, 15)).toEqual([-10, 0.5, 0])
    expect(colorUniforms({ ...defaults(), curveR: [[0, 0.1], [1, 1]] }, ctx).u_useCurves).toBe(true)
    expect(colorUniforms({ ...defaults(), vibrance: 20 }, ctx).u_useHsl).toBe(true)
  })
})

describe('Couleur : shader', () => {
  it('déclare ses uniforms calculés ; les courbes et la LUT sont des samplers', () => {
    for (const name of Object.keys(colorUniforms(defaults(), ctx))) expect(frag).toMatch(new RegExp(`uniform\\s+\\w+\\s+${name}\\b`))
    const decl = paramDeclarations(effect.params)
    for (const k of ['curve', 'curveR', 'curveG', 'curveB', 'lut', 'monoGradient']) expect(decl).toContain(`uniform sampler2D u_${k};`)
    expect(decl).toContain('uniform vec2 u_lutSize;')
    expect(frag).not.toMatch(/#version|precision\s|uniform\s+sampler2D\s+u_input\b|out\s+vec4\s+outColor/)
  })

  it('une gamme par jeu de réglages, visible seulement quand elle est choisie', () => {
    for (const r of RANGES)
      for (const p of ['hue', 'sat', 'lum']) expect(effect.params[`${p}${r.key}`].visibleIf).toEqual({ param: 'range', equals: r.key })
  })
})
