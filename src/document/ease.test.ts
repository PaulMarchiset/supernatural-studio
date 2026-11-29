import { describe, expect, it } from 'vitest'

import { setKeyframe, valueAt } from './animation'
import { EASE_PRESETS, easeAt, normalizeEase } from './ease'
import { layerKeyEase, moveKeyframe, setLayerKeyEase } from './keyframes'
import { createEffectLayer, insertLayer } from './ops'
import { emptyProject, type Animated, type EffectLayer, type ParamSlot } from './types'

const preset = (id: string) => EASE_PRESETS.find((p) => p.id === id)!.ease

describe('courbes des images-clés', () => {
  it('linéaire, maintien, bornes', () => {
    expect(easeAt(undefined, 0.3)).toBe(0.3)
    expect(easeAt('hold', 0.99)).toBe(0)
    expect(easeAt('hold', 1)).toBe(1)
    for (const p of EASE_PRESETS) {
      expect(easeAt(p.ease, 0)).toBe(0)
      expect(easeAt(p.ease, 1)).toBe(1)
    }
  })

  it('douce : lente aux bords, symétrique, rapide au milieu', () => {
    const s = preset('smooth')
    expect(easeAt(s, 0.1)).toBeLessThan(0.1)
    expect(easeAt(s, 0.5)).toBeCloseTo(0.5, 5)
    expect(easeAt(s, 0.9)).toBeGreaterThan(0.9)
    expect(easeAt(s, 0.25) + easeAt(s, 0.75)).toBeCloseTo(1, 5)
  })

  it('entrée / sortie et dépassement (élan)', () => {
    expect(easeAt(preset('in'), 0.3)).toBeLessThan(0.3)
    expect(easeAt(preset('out'), 0.3)).toBeGreaterThan(0.3)
    const peak = Math.max(...Array.from({ length: 99 }, (_, i) => easeAt(preset('overshoot'), (i + 1) / 100)))
    expect(peak).toBeGreaterThan(1)
  })

  it('Bézier évaluée correctement (courbe CSS ease, valeur de référence)', () => {
    // cubic-bezier(0.25, 0.1, 0.25, 1) à x = 0,5 ≈ 0,8024
    expect(easeAt([0.25, 0.1, 0.25, 1], 0.5)).toBeCloseTo(0.8024, 3)
  })

  it('normalisation : x bornés, diagonale = linéaire', () => {
    expect(normalizeEase([-1, 0.2, 2, 0.9])).toEqual([0, 0.2, 1, 0.9])
    expect(normalizeEase([0.3, 0.3, 0.7, 0.7])).toBeUndefined()
  })

  it('la valeur suit la courbe ; la courbe survit au remplacement et au déplacement', () => {
    let s: ParamSlot = setKeyframe(setKeyframe(0, 0, 0), 1, 10)
    s = { keyframes: (s as Animated).keyframes.map((k) => (k.t === 0 ? { ...k, ease: 'hold' as const } : k)) }
    expect(valueAt(s, 0.5)).toBe(0)
    s = setKeyframe(s, 0, 2)
    expect((s as Animated).keyframes[0].ease).toBe('hold')
    s = moveKeyframe(s, 0, 0.2)
    expect((s as Animated).keyframes[0]).toEqual({ t: 0.2, v: 2, ease: 'hold' })
  })

  it('courbe appliquée à toutes les pistes du losange fusionné', () => {
    const layer: EffectLayer = {
      ...createEffectLayer('levels', 'Niveaux', {}),
      params: { exposure: setKeyframe(setKeyframe(0, 0, 0), 1, 1), contrast: setKeyframe(setKeyframe(1, 0, 1), 1, 2) },
    }
    let p = insertLayer(emptyProject(), layer)
    p = setLayerKeyEase(p, layer.id, 0, preset('smooth'))
    expect(layerKeyEase(p.layers[0], 0)).toEqual(preset('smooth'))
    p = setLayerKeyEase(p, layer.id, 0, undefined, ['param:contrast'])
    expect(layerKeyEase(p.layers[0], 0)).toBeNull()
    expect(layerKeyEase(p.layers[0], 0, ['param:contrast'])).toBeUndefined()
  })
})
