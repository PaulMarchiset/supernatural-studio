import { describe, expect, it } from 'vitest'

import { createEffectLayer, findLayer, insertLayer } from '../../document/ops'
import { emptyProject, type EffectLayer } from '../../document/types'
import { effectivePressure, isLiquifyLayer, layerStrokes, makePoint, stepSize, writeStrokes } from './brush'
import type { Stroke } from './strokes'

describe('pinceau de fluidité', () => {
  const layer = createEffectLayer('liquify', 'Fluidité', { strokes: [] })
  const project = insertLayer(emptyProject(), layer)

  it('ne s’applique qu’aux calques de fluidité', () => {
    expect(isLiquifyLayer(layer)).toBe(true)
    expect(isLiquifyLayer(createEffectLayer('levels', 'Niveaux', {}))).toBe(false)
    expect(isLiquifyLayer(null)).toBe(false)
  })

  it('écrit les traits', () => {
    const s: Stroke = { mode: 'push', size: 100, strength: 0.5, points: [makePoint([0.123456789, 0.5], 1)] }
    const p = writeStrokes(project, layer.id, [s], 0)
    const l = findLayer(p.layers, layer.id) as EffectLayer
    expect(layerStrokes(l, 0)).toHaveLength(1)
    expect(layerStrokes(l, 0)[0].points[0].x).toBe(0.12346)
  })

  it('taille : pas multiplicatif borné', () => {
    expect(stepSize(100, 1)).toBe(112)
    expect(stepSize(100, -1)).toBe(89)
    expect(stepSize(4, -1)).toBe(4)
    expect(stepSize(4000, 1)).toBe(4000)
  })

  it('pression du stylet seulement', () => {
    expect(effectivePressure('mouse', 0.5, true)).toBe(1)
    expect(effectivePressure('pen', 0.3, true)).toBe(0.3)
    expect(effectivePressure('pen', 0.3, false)).toBe(1)
  })
})
