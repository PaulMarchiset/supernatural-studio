import { describe, expect, it } from 'vitest'

import { createEffectLayer, insertLayer } from './ops'
import { applyPreset, parsePresets, presetFromLayer, presetsFor, serializePresets } from './presets'
import { emptyProject, type EffectLayer } from './types'

describe('préréglages', () => {
  const layer = createEffectLayer('shape-rotate', 'Anneaux', { anneaux: 12, vitesse: { keyframes: [{ t: 0, v: 0 }, { t: 1, v: 90 }] } }) as EffectLayer

  it('aller-retour fichier, entrées invalides ignorées', () => {
    const p = presetFromLayer(layer, ' Tunnel ', 'p1', 5)
    expect(p).toMatchObject({ id: 'p1', name: 'Tunnel', effectId: 'shape-rotate', createdAt: 5 })
    expect(parsePresets(serializePresets([p]))).toEqual([p])
    expect(parsePresets('{"presets":[{"id":1},null]}')).toEqual([])
    expect(parsePresets('pas du json')).toEqual([])
    expect(parsePresets(null)).toEqual([])
  })

  it('appliqué à un calque du même effet seulement, sans partager les objets', () => {
    const preset = presetFromLayer(layer, 'Tunnel', 'p1')
    const other = createEffectLayer('shape-rotate', 'Anneaux 2', { anneaux: 3 })
    const blur = createEffectLayer('blur', 'Flou', { radius: 4 })
    let proj = insertLayer(insertLayer(emptyProject(), other), blur)
    proj = applyPreset(applyPreset(proj, other.id, preset), blur.id, preset)
    const [a, b] = proj.layers as EffectLayer[]
    expect(a.params).toEqual(layer.params)
    expect(a.params).not.toBe(preset.params)
    expect(b.params).toEqual({ radius: 4 })
  })

  it('par effet, triés par nom', () => {
    const a = presetFromLayer(layer, 'b', '1')
    const b = presetFromLayer(layer, 'a', '2')
    expect(presetsFor([a, b], 'shape-rotate').map((p) => p.name)).toEqual(['a', 'b'])
    expect(presetsFor([a, b], 'blur')).toEqual([])
  })
})

describe('groupes isolés', () => {
  it('nouveau groupe isolé, région non, relu depuis le fichier', async () => {
    const { createGroupLayer, createRegion, setGroupIsolate } = await import('./ops')
    const { parseProject, serializeProject } = await import('./serialize')
    const g = createGroupLayer()
    expect(g.isolate).toBe(true)
    let p = insertLayer(emptyProject(), g)
    p = createRegion(p, null).project
    const back = parseProject(serializeProject(p))
    expect(back.layers.map((l) => (l.kind === 'group' ? (l.isolate ?? false) : null))).toEqual([true, false])
    const off = setGroupIsolate(p, g.id, false)
    expect(off.layers[0].kind === 'group' && off.layers[0].isolate).toBe(false)
  })
})
