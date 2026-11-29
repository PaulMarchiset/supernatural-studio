import { describe, expect, it } from 'vitest'

import { createEffectLayer, insertLayer } from './ops'
import { createFade, fadeSignature, fadeWeight, resolveFade, setFade, setFadePoint } from './fade'
import { emptyProject, type Layer } from './types'
import { setKeyframe } from './animation'

describe('progression', () => {
  const lin = { kind: 'linear' as const, start: [0.25, 0.5] as [number, number], end: [0.75, 0.5] as [number, number], invert: false }

  it('linéaire : plein avant le début, nul après la fin, moitié au milieu', () => {
    expect(fadeWeight(lin, [0, 0.5], 100, 100)).toBe(1)
    expect(fadeWeight(lin, [0.5, 0.9], 100, 100)).toBeCloseTo(0.5)
    expect(fadeWeight(lin, [1, 0.1], 100, 100)).toBe(0)
  })

  it('inverser échange les côtés', () => {
    const inv = { ...lin, invert: true }
    expect(fadeWeight(inv, [0, 0.5], 100, 100)).toBe(0)
    expect(fadeWeight(inv, [1, 0.5], 100, 100)).toBe(1)
  })

  it('radiale circulaire même sur une image non carrée', () => {
    const rad = { kind: 'radial' as const, start: [0.5, 0.5] as [number, number], end: [0.75, 0.5] as [number, number], invert: false }
    // Image 200×100 : rayon 50 px. Même distance horizontale et verticale → même poids.
    const h = fadeWeight(rad, [0.5 + 25 / 200, 0.5], 200, 100)
    const v = fadeWeight(rad, [0.5, 0.5 + 25 / 100], 200, 100)
    expect(h).toBeCloseTo(v)
    expect(fadeWeight(rad, [0.5, 0.5], 200, 100)).toBe(1)
    expect(fadeWeight(rad, [1, 1], 200, 100)).toBe(0)
  })

  it('points animés résolus au temps t, et déplacés en image-clé', () => {
    const layer: Layer = { ...createEffectLayer('levels', 'Niveaux', {}), fade: createFade('linear') }
    let p = insertLayer(emptyProject(), layer)
    p = setFade(p, layer.id, { ...createFade('linear'), start: setKeyframe(setKeyframe([0, 0.5], 0, [0, 0.5]), 2, [1, 0.5]) as never })
    expect(resolveFade(p.layers[0].fade, 1)?.start).toEqual([0.5, 0.5])
    p = setFadePoint(p, layer.id, 'start', [0.2, 0.2], 2)
    expect(resolveFade(p.layers[0].fade, 2)?.start).toEqual([0.2, 0.2])
    expect(resolveFade(p.layers[0].fade, 0)?.start).toEqual([0, 0.5])
    expect(fadeSignature(null)).toBe('')
    expect(resolveFade(undefined, 0)).toBeNull()
  })
})
