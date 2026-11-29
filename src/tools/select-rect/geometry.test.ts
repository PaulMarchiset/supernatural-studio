import { describe, expect, it } from 'vitest'

import { emptyProject } from '../../document/types'
import { clampRect, handlePoints, hitPoint, rectFromDrag, rectToShape, replaceShape, resizeRect, shapeToRect } from './geometry'

describe('rectangle de sélection', () => {
  it('glisser dans tous les sens, Maj = carré, Alt = depuis le centre', () => {
    expect(rectFromDrag([10, 10], [30, 20], false, false)).toEqual([10, 10, 20, 10])
    expect(rectFromDrag([30, 20], [10, 10], false, false)).toEqual([10, 10, 20, 10])
    expect(rectFromDrag([10, 10], [30, 15], true, false)).toEqual([10, 10, 20, 20])
    expect(rectFromDrag([10, 10], [0, 15], true, false)).toEqual([0, 10, 10, 10])
    expect(rectFromDrag([50, 50], [60, 55], false, true)).toEqual([40, 45, 20, 10])
    expect(rectFromDrag([50, 50], [60, 55], true, true)).toEqual([40, 40, 20, 20])
  })

  it('découpe à l’image, null si vide', () => {
    expect(clampRect([-10, -10, 30, 30], 100, 50)).toEqual([0, 0, 20, 20])
    expect(clampRect([90, 40, 30, 30], 100, 50)).toEqual([90, 40, 10, 10])
    expect(clampRect([200, 0, 10, 10], 100, 50)).toBeNull()
  })

  it('pixels image ⇄ uv du masque', () => {
    const s = rectToShape([25, 10, 50, 20], 100, 40)
    expect(s).toEqual({ type: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5 })
    expect(shapeToRect(s as Extract<typeof s, { type: 'rect' }>, 100, 40)).toEqual([25, 10, 50, 20])
  })

  it('poignées : coins et milieux, redimensionnement et retournement', () => {
    const r: [number, number, number, number] = [10, 10, 20, 10]
    const pts = handlePoints(r)
    expect(pts).toHaveLength(8)
    expect(pts[4]).toEqual([30, 20])
    expect(hitPoint(pts, [31, 21], 3)).toBe(4)
    expect(hitPoint(pts, [100, 100], 3)).toBe(-1)
    expect(resizeRect(r, 4, [40, 40])).toEqual([10, 10, 30, 30])
    expect(resizeRect(r, 1, [99, 0])).toEqual([10, 0, 20, 20])
    expect(resizeRect(r, 7, [40, 99])).toEqual([30, 10, 10, 10])
  })

  it('remplace une forme d’un masque vectoriel', () => {
    const p = { ...emptyProject(), masks: { m: { id: 'm', name: 'M', kind: 'vector' as const, feather: 0, shapes: [rectToShape([0, 0, 1, 1], 1, 1)] } } }
    const q = replaceShape(p, 'm', 0, rectToShape([0, 0, 1, 1], 2, 2))
    const m = q.masks.m
    expect(m.kind === 'vector' && m.shapes[0]).toEqual({ type: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 })
    expect(replaceShape(p, 'm', 5, rectToShape([0, 0, 1, 1], 2, 2))).toBe(p)
  })
})
