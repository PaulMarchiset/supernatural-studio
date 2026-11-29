import { describe, expect, it } from 'vitest'

import { createEffectLayer, createRegion, findLayer, insertLayer } from '../../document/ops'
import { emptyProject, type GroupLayer, type Project } from '../../document/types'
import { decodeMask } from './raster'
import { applyShape, clearMask, resolveTarget, wantsNewRegion } from './region'

const rect = { type: 'rect', x: 0, y: 0, w: 0.5, h: 1 } as const

function withLayer(): { p: Project; id: string } {
  const l = createEffectLayer('levels', 'Niveaux', {})
  return { p: insertLayer(emptyProject(), l), id: l.id }
}

describe('cible de la sélection', () => {
  it('sans masque : crée le masque vectoriel sur le calque actif', () => {
    const { p, id } = withLayer()
    const t = resolveTarget(p, id, false)
    expect(t).toMatchObject({ layerId: id, mask: null, region: false })
    const q = applyShape(t, rect, 'replace', 3, 100, 100)
    const l = findLayer(q.layers, id)!
    expect(l.maskId).toBe(t.maskId)
    expect(q.masks[t.maskId]).toMatchObject({ kind: 'vector', shapes: [rect], feather: 3 })
  })

  it('avec masque : l’édite (ajouter = union vectorielle)', () => {
    const { p, id } = withLayer()
    const q = applyShape(resolveTarget(p, id, false), rect, 'replace', 0, 100, 100)
    const t2 = resolveTarget(q, id, false)
    expect(t2.mask?.id).toBe(findLayer(q.layers, id)!.maskId)
    const r = applyShape(t2, { type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.1 }, 'add', 0, 100, 100)
    const m = r.masks[t2.maskId]
    expect(m.kind === 'vector' && m.shapes.length).toBe(2)
    expect(Object.keys(r.masks)).toHaveLength(1)
  })

  it('nouvelle région : groupe masqué contenant le calque actif', () => {
    const { p, id } = withLayer()
    const t = resolveTarget(p, id, true)
    expect(t.region).toBe(true)
    const q = applyShape(t, rect, 'replace', 0, 100, 100)
    expect(q.layers).toHaveLength(1)
    const g = q.layers[0] as GroupLayer
    expect(g).toMatchObject({ kind: 'group', name: 'Région', maskId: t.maskId })
    expect(g.children.map((c) => c.id)).toEqual([id])
    expect(g.children[0].maskId).toBeNull()
  })

  it('Région du menu (createRegion) active : les outils éditent son masque, sans imbriquer', () => {
    const { p, id } = withLayer()
    const { project, groupId } = createRegion(p, id)
    const group = findLayer(project.layers, groupId)!
    for (const option of [false, true]) {
      const t = resolveTarget(project, groupId, wantsNewRegion(group, option, false))
      expect(t).toMatchObject({ layerId: groupId, maskId: group.maskId, region: false })
      const q = applyShape(t, rect, 'replace', 0, 100, 100)
      expect(Object.keys(q.masks)).toEqual([group.maskId])
      expect(q.masks[group.maskId!]).toMatchObject({ kind: 'vector', shapes: [rect] })
      expect(q.layers).toHaveLength(project.layers.length)
    }
    // Ajouter : le rectangle central du menu est conservé.
    const t = resolveTarget(project, groupId, false)
    const added = applyShape(t, rect, 'add', 0, 100, 100).masks[group.maskId!]
    expect(added.kind === 'vector' && added.shapes).toHaveLength(2)
    // Pinceau / soustraire : le masque passe en raster sous le même id.
    const sub = applyShape(t, rect, 'subtract', 0, 40, 40).masks[group.maskId!]
    expect(sub.kind).toBe('raster')
  })

  it('sans calque actif : région vide en haut de la pile', () => {
    const { p } = withLayer()
    const t = resolveTarget(p, null, false)
    expect(t.region).toBe(true)
    expect(t.project.layers).toHaveLength(2)
    expect(t.project.layers[1]).toMatchObject({ kind: 'group', children: [] })
  })

  it('option nouvelle région : pas d’imbrication si le groupe actif est déjà masqué (sauf forcé)', () => {
    const { p, id } = withLayer()
    const l = findLayer(p.layers, id)!
    expect(wantsNewRegion(l, false, false)).toBe(false)
    expect(wantsNewRegion(l, true, false)).toBe(true)
    expect(wantsNewRegion(null, false, false)).toBe(true)
    const region = { kind: 'group', maskId: 'm', children: [] } as unknown as GroupLayer
    expect(wantsNewRegion(region, true, false)).toBe(false)
    expect(wantsNewRegion(region, true, true)).toBe(true)
  })

  it('soustraire : passe en raster ; sans masque, part de « tout »', () => {
    const { p, id } = withLayer()
    const t = resolveTarget(p, id, false)
    const q = applyShape(t, rect, 'subtract', 0, 40, 20)
    const m = q.masks[t.maskId]
    expect(m.kind).toBe('raster')
    if (m.kind !== 'raster') return
    const buf = decodeMask(q.assets[m.assetId])!
    expect([buf.width, buf.height]).toEqual([40, 20])
    expect(buf.data[5 * 40 + 5]).toBe(0)
    expect(buf.data[5 * 40 + 35]).toBe(255)
  })

  it('remplacer un masque raster par un rectangle : redevient vectoriel, asset orphelin supprimé', () => {
    const { p, id } = withLayer()
    const t = resolveTarget(p, id, false)
    const q = applyShape(t, rect, 'subtract', 0, 40, 20)
    expect(Object.keys(q.assets)).toHaveLength(1)
    const r = applyShape(resolveTarget(q, id, false), rect, 'replace', 0, 40, 20)
    expect(r.masks[t.maskId].kind).toBe('vector')
    expect(Object.keys(r.assets)).toHaveLength(0)
  })

  it('ajouter à un masque raster : union pixel par pixel', () => {
    const { p, id } = withLayer()
    const q = applyShape(resolveTarget(p, id, false), { type: 'rect', x: 0, y: 0, w: 1, h: 1 }, 'subtract', 0, 40, 20)
    const r = applyShape(resolveTarget(q, id, false), { type: 'rect', x: 0.5, y: 0, w: 0.5, h: 1 }, 'add', 0, 40, 20)
    const m = r.masks[findLayer(r.layers, id)!.maskId!]
    if (m.kind !== 'raster') throw new Error('raster attendu')
    const buf = decodeMask(r.assets[m.assetId])!
    expect(buf.data[10 * 40 + 5]).toBe(0)
    expect(buf.data[10 * 40 + 30]).toBe(255)
  })

  it('désélectionner : retire le masque du calque et l’asset', () => {
    const { p, id } = withLayer()
    const t = resolveTarget(p, id, false)
    const q = applyShape(t, rect, 'subtract', 0, 40, 20)
    const r = clearMask(q, t.maskId)
    expect(findLayer(r.layers, id)!.maskId).toBeNull()
    expect(r.masks).toEqual({})
    expect(r.assets).toEqual({})
  })
})
