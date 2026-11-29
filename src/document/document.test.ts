import { describe, expect, it } from 'vitest'

import { removeKeyframe, resolveParams, setKeyframe, valueAt } from './animation'
import { createEffectLayer, createGroupLayer, findLayer, insertLayer, moveLayer, reparentLayer, setParam } from './ops'
import { parseProject, serializeProject } from './serialize'
import { DocumentStore } from './store'
import { emptyProject } from './types'

describe('animation', () => {
  it('interpole linéairement nombres, points et couleurs', () => {
    let slot = setKeyframe(0, 0, 0)
    slot = setKeyframe(slot, 2, 10)
    expect(valueAt(slot, 1)).toBe(5)
    expect(valueAt(slot, -1)).toBe(0)
    expect(valueAt(slot, 3)).toBe(10)
    const pts = setKeyframe(setKeyframe([0, 0], 0, [0, 0]), 1, [1, 2])
    expect(valueAt(pts, 0.5)).toEqual([0.5, 1])
    const list = setKeyframe(setKeyframe([[0, 0]], 0, [[0, 0], [1, 1]]), 1, [[1, 0], [1, 3]])
    expect(valueAt(list, 0.5)).toEqual([
      [0.5, 0],
      [1, 2],
    ])
    const col = setKeyframe(setKeyframe('#000000', 0, '#000000'), 1, '#ffffff')
    expect(String(valueAt(col, 0.5))).toMatch(/^#[0-9a-f]{6}$/)
  })

  it('redevient statique quand on supprime la dernière image-clé', () => {
    const slot = setKeyframe(3, 1, 4)
    expect(removeKeyframe(slot, 1)).toBe(4)
  })

  it('complète les paramètres manquants avec les défauts', () => {
    const schema = { a: { type: 'number', label: 'a', default: 2, min: 0, max: 5 } } as const
    expect(resolveParams({}, schema, 0)).toEqual({ a: 2 })
  })
})

describe('ops', () => {
  it('insère, déplace et regroupe des calques', () => {
    const a = createEffectLayer('levels', 'A', {})
    const b = createEffectLayer('levels', 'B', {})
    let p = insertLayer(insertLayer(emptyProject(), a), b)
    expect(p.layers.map((l) => l.name)).toEqual(['A', 'B'])
    p = moveLayer(p, 'nope', 1)
    p = moveLayer(p, b.id, -1)
    expect(p.layers.map((l) => l.name)).toEqual(['B', 'A'])
    const g = createGroupLayer()
    p = insertLayer(p, g)
    p = reparentLayer(p, a.id, g.id, 0)
    expect(p.layers.length).toBe(2)
    expect(findLayer(p.layers, a.id)).toBeDefined()
    // Un groupe ne peut pas entrer dans lui-même.
    expect(reparentLayer(p, g.id, g.id, 0)).toBe(p)
  })

  it('écrit dans l’image-clé courante si le paramètre est animé', () => {
    const l = createEffectLayer('levels', 'L', { exposure: { keyframes: [{ t: 0, v: 0 }] } })
    let p = insertLayer(emptyProject(), l)
    p = setParam(p, l.id, 'exposure', 2, 1)
    const slot = (findLayer(p.layers, l.id) as typeof l).params.exposure
    expect(valueAt(slot, 1)).toBe(2)
    expect(valueAt(slot, 0)).toBe(0)
  })
})

describe('store', () => {
  it('annule / rétablit et fusionne les gestes', () => {
    const s = new DocumentStore()
    s.apply('n1', (p) => ({ ...p, name: '1' }), { coalesce: 'name' })
    s.apply('n2', (p) => ({ ...p, name: '2' }), { coalesce: 'name' })
    expect(s.get().name).toBe('2')
    s.undo()
    expect(s.get().name).toBe('Sans titre')
    s.redo()
    expect(s.get().name).toBe('2')
    s.begin('geste')
    s.apply('a', (p) => ({ ...p, name: 'a' }))
    s.apply('b', (p) => ({ ...p, name: 'b' }))
    s.commit()
    s.undo()
    expect(s.get().name).toBe('2')
  })
})

describe('serialize', () => {
  it('fait un aller-retour JSON', () => {
    const l = createEffectLayer('levels', 'L', { exposure: 1 })
    const p = { ...insertLayer(emptyProject(), l), name: 'Test' }
    const back = parseProject(serializeProject(p))
    expect(back).toEqual(p)
  })
  it('refuse un fichier étranger', () => {
    expect(() => parseProject('{"hello":1}')).toThrow()
  })
})

describe('régions', () => {
  it('ajoute un effet DANS le groupe sélectionné', async () => {
    const { addLayerNear, createRegion } = await import('./ops')
    const r = createRegion(emptyProject(), null)
    const fx = createEffectLayer('levels', 'L', {})
    const p = addLayerNear(r.project, fx, r.groupId)
    const g = findLayer(p.layers, r.groupId)
    expect(g?.kind === 'group' && g.children.map((c) => c.id)).toEqual([fx.id])
    expect(g?.maskId && p.masks[g.maskId]?.kind).toBe('vector')
  })
})

describe('modifications non enregistrées', () => {
  it('suit l’état enregistré', () => {
    const s = new DocumentStore()
    expect(s.isDirty()).toBe(false)
    s.apply('n', (p) => ({ ...p, name: 'x' }))
    expect(s.isDirty()).toBe(true)
    s.markSaved()
    expect(s.isDirty()).toBe(false)
    s.replace(emptyProject())
    expect(s.isDirty()).toBe(false)
  })
})
