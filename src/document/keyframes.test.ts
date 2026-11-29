import { describe, expect, it } from 'vitest'

import { keyframeTimes, setKeyframe } from './animation'
import { animatedTracks, formatTrackValue, keysEase, moveKeyframe, moveKeys, moveLayerKeyframes, removeLayerKeyframes, sameKey, setKeysEase, toggleKey } from './keyframes'
import { createEffectLayer, insertLayer } from './ops'
import { emptyProject, type EffectLayer, type ParamSlot } from './types'

const anim = (pairs: [number, number][]): ParamSlot => pairs.reduce<ParamSlot>((s, [t, v]) => setKeyframe(s, t, v), 0)

function project() {
  const layer: EffectLayer = {
    ...createEffectLayer('levels', 'Niveaux', {}),
    opacity: anim([
      [0, 1],
      [2, 0],
    ]) as never,
    params: { exposure: anim([[0, 0], [1, 2]]), contrast: 1 },
  }
  return { p: insertLayer(emptyProject(), layer), id: layer.id }
}

describe('images-clés : pistes', () => {
  it('liste les pistes animées seulement', () => {
    const { p } = project()
    expect(animatedTracks(p.layers[0]).map((t) => t.id)).toEqual(['opacity', 'param:exposure'])
  })

  it('déplacer une image-clé remplace celle de destination et garde l’ordre', () => {
    const s = anim([
      [0, 1],
      [1, 2],
      [2, 3],
    ])
    const m = moveKeyframe(s, 0, 2)
    expect(keyframeTimes(m)).toEqual([1, 2])
    expect(formatTrackValue(m, 2)).toBe('1')
    expect(moveKeyframe(s, 5, 1)).toBe(s)
  })

  it('le losange fusionné déplace toutes les pistes ; une piste peut bouger seule', () => {
    const { p, id } = project()
    const all = moveLayerKeyframes(p, id, 0, 0.5)
    const l = all.layers[0] as EffectLayer
    expect(keyframeTimes(l.opacity as never)).toEqual([0.5, 2])
    expect(keyframeTimes(l.params.exposure)).toEqual([0.5, 1])
    const one = moveLayerKeyframes(p, id, 0, 0.5, ['param:exposure']).layers[0] as EffectLayer
    expect(keyframeTimes(one.opacity as never)).toEqual([0, 2])
    expect(keyframeTimes(one.params.exposure)).toEqual([0.5, 1])
  })

  it('supprimer la dernière image-clé rend la piste fixe', () => {
    const { p, id } = project()
    let q = removeLayerKeyframes(p, id, 0)
    q = removeLayerKeyframes(q, id, 1)
    const l = q.layers[0] as EffectLayer
    expect(l.params.exposure).toBe(2)
    expect(keyframeTimes(l.opacity as never)).toEqual([2])
  })
})

describe('images-clés : sélection multiple', () => {
  it('ajouter / retirer une image-clé de la sélection', () => {
    const a = { t: 0, ids: null }
    const b = { t: 1, ids: ['param:exposure'] }
    expect(toggleKey([a], b)).toEqual([a, b])
    expect(toggleKey([a, b], { t: 1, ids: ['param:exposure'] })).toEqual([a])
    expect(sameKey(a, { t: 0, ids: ['opacity'] })).toBe(false)
  })

  it('une courbe posée sur plusieurs images-clés à la fois', () => {
    const { p, id } = project()
    const keys = [
      { t: 0, ids: null },
      { t: 1, ids: ['param:exposure'] },
    ]
    const eased = setKeysEase(p, id, keys, [0.42, 0, 0.58, 1])
    expect(keysEase(eased.layers[0], keys)).toEqual([0.42, 0, 0.58, 1])
    expect(keysEase(p.layers[0], keys)).toBeUndefined()
    // Courbes différentes : pas de courbe commune.
    expect(keysEase(setKeysEase(eased, id, [keys[0]], 'hold').layers[0], keys)).toBeNull()
  })

  it('déplacer plusieurs images-clés du même écart, sans sortir de la timeline', () => {
    const { p, id } = project()
    // Opacité à 0 et 2, exposition à 0 et 1 : on décale les deux images-clés de l'exposition.
    const keys = [
      { t: 0, ids: ['param:exposure'] },
      { t: 1, ids: ['param:exposure'] },
    ]
    const r = moveKeys(p, id, keys, 0.5, 5)
    expect(r.delta).toBe(0.5)
    const l = r.project.layers[0] as EffectLayer
    expect(keyframeTimes(l.params.exposure)).toEqual([0.5, 1.5])
    expect(keyframeTimes(l.opacity as ParamSlot)).toEqual([0, 2])
    // Vers la gauche : borné à 0 ; l'ordre de traitement évite d'écraser une voisine.
    const left = moveKeys(r.project, id, [{ t: 0.5, ids: null }, { t: 1.5, ids: ['param:exposure'] }], -3, 5)
    expect(left.delta).toBe(-0.5)
    expect(keyframeTimes((left.project.layers[0] as EffectLayer).params.exposure)).toEqual([0, 1])
    expect(moveKeys(p, id, keys, 10, 1.5).delta).toBe(0.5)
  })
})
