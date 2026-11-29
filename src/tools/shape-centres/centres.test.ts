import { describe, expect, it } from 'vitest'

import { valueAt } from '../../document/animation'
import { createEffectLayer, findLayer, insertLayer, setParamSlot } from '../../document/ops'
import type { Vec2 } from '../../document/params'
import { emptyProject, type EffectLayer, type Project } from '../../document/types'
import {
  addCentre,
  adjustSystem,
  editAllCentres,
  hitCentre,
  isShapeRotate,
  MAX_CENTRES,
  moveCentre,
  readCentres,
  readNumber,
  readSystems,
  removeAt,
  writeCentres,
  writeSystems,
} from './centres'

function project(): { p: Project; id: string } {
  const layer = createEffectLayer('shape-rotate', 'Rotation', { points: [[0.5, 0.5]] })
  return { p: insertLayer(emptyProject(), layer), id: layer.id }
}

const pointsOf = (p: Project, id: string) => (findLayer(p.layers, id) as EffectLayer).params.points

describe('centres', () => {
  it('reconnaît les calques de l’effet', () => {
    const { p, id } = project()
    expect(isShapeRotate(findLayer(p.layers, id))).toBe(true)
    expect(isShapeRotate(createEffectLayer('levels', 'N', {}))).toBe(false)
    expect(isShapeRotate(null)).toBe(false)
  })

  it('ajoute dans la limite, déplace, supprime', () => {
    let pts: Vec2[] = [[0.5, 0.5]]
    pts = addCentre(pts, [0.2, 9])
    expect(pts).toEqual([
      [0.5, 0.5],
      [0.2, 2],
    ])
    pts = moveCentre(pts, 0, [0.1, 0.3])
    expect(pts[0]).toEqual([0.1, 0.3])
    expect(removeAt(pts, 0)).toEqual([[0.2, 2]])
    const full = Array.from({ length: MAX_CENTRES }, () => [0, 0] as Vec2)
    expect(addCentre(full, [1, 1])).toBe(full)
  })

  it('sélectionne la poignée la plus proche dans le rayon', () => {
    const screen: [number, number][] = [
      [100, 100],
      [106, 100],
      [300, 300],
    ]
    expect(hitCentre(screen, [105, 101], 9)).toBe(1)
    expect(hitCentre(screen, [200, 200], 9)).toBe(-1)
  })

  it('écrit statique, puis en images-clés', () => {
    const { p, id } = project()
    const a = writeCentres(p, id, [[0.1, 0.1]], 0)
    expect(pointsOf(a, id)).toEqual([[0.1, 0.1]])
    // Animé (◆ du panneau) : l'écriture ajoute / met à jour l'image-clé au temps courant.
    const b = setParamSlot(a, id, 'points', { keyframes: [{ t: 1, v: [[0.2, 0.2]] }] })
    const c = writeCentres(b, id, [[0.4, 0.4]], 3)
    const slot = pointsOf(c, id)
    expect(valueAt(slot, 1)).toEqual([[0.2, 0.2]])
    expect(valueAt(slot, 3)).toEqual([[0.4, 0.4]])
    expect(readCentres(findLayer(c.layers, id), 2)[0][0]).toBeCloseTo(0.3)
  })

  it('ajoute / supprime un centre dans toutes les images-clés', () => {
    const { p, id } = project()
    const anim = setParamSlot(p, id, 'points', {
      keyframes: [
        { t: 0, v: [[0.1, 0.1]] },
        { t: 2, v: [[0.5, 0.5]] },
      ],
    })
    const added = editAllCentres(anim, id, (pts) => addCentre(pts, [0.9, 0.9]))
    const mid = readCentres(findLayer(added.layers, id), 1)
    expect(mid).toHaveLength(2)
    expect(mid[0][0]).toBeCloseTo(0.3)
    expect(mid[1]).toEqual([0.9, 0.9])
    const removed = editAllCentres(added, id, (pts) => removeAt(pts, 0))
    expect(valueAt(pointsOf(removed, id), 0)).toEqual([[0.9, 0.9]])
    expect(valueAt(pointsOf(removed, id), 2)).toEqual([[0.9, 0.9]])
    // Statique.
    expect(pointsOf(editAllCentres(p, id, (pts) => removeAt(pts, 0)), id)).toEqual([])
  })

  it('réglages par centre : complétés, bornés, écrits', () => {
    const { p, id } = project()
    const l = findLayer(p.layers, id)
    expect(readSystems(l, 2)).toEqual([
      { r: 1, n: 0 },
      { r: 1, n: 0 },
    ])
    const big = adjustSystem({ r: 1, n: 0 }, 1e6, 0)
    expect(big.r).toBe(20)
    expect(adjustSystem({ r: 1, n: 2 }, 1, -1)).toEqual({ r: 1, n: 1 })
    const q = writeSystems(p, id, [{ r: 2, n: -1 }])
    expect(readSystems(findLayer(q.layers, id), 2)).toEqual([
      { r: 2, n: -1 },
      { r: 1, n: 0 },
    ])
    expect(readNumber(findLayer(q.layers, id), 'rayon', 0, 600)).toBe(600)
  })

  it('ignore les valeurs invalides', () => {
    const { p, id } = project()
    const bad = writeCentres(p, id, [[0.1, 0.1], 'x' as unknown as Vec2], 0)
    expect(readCentres(findLayer(bad.layers, id), 0)).toEqual([[0.1, 0.1]])
  })
})
