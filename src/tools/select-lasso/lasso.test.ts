import { describe, expect, it } from 'vitest'

import type { Vec2 } from '../../document/params'
import { emptyProject } from '../../document/types'
import { appendIfFar, closesAt, editablePolygons, lassoToPolygon, MAX_HANDLES, movePolygonPoint } from './lasso'
import { rasterizeShapes } from '../_kit/raster'

describe('lasso', () => {
  it('main levée : ignore les points trop proches', () => {
    const pts: Vec2[] = [[0, 0]]
    expect(appendIfFar(pts, [0.5, 0], 1)).toBe(false)
    expect(appendIfFar(pts, [2, 0], 1)).toBe(true)
    expect(pts).toHaveLength(2)
  })

  it('fermeture près du premier sommet (au moins 3 sommets)', () => {
    const tri: Vec2[] = [[0, 0], [10, 0], [10, 10]]
    expect(closesAt(tri, [2, 2], 5)).toBe(true)
    expect(closesAt(tri, [8, 8], 5)).toBe(false)
    expect(closesAt(tri.slice(0, 2), [0, 0], 5)).toBe(false)
  })

  it('tracé pixels → polygone uv simplifié ; rejette les tracés dégénérés', () => {
    const pts: Vec2[] = []
    for (let i = 0; i <= 50; i++) pts.push([i * 2, 0])
    pts.push([100, 50], [0, 50])
    const poly = lassoToPolygon(pts, 200, 100, 0.5)!
    expect(poly).toEqual([[0, 0], [0.5, 0], [0.5, 0.5], [0, 0.5]])
    expect(lassoToPolygon([[0, 0], [1, 0]], 100, 100, 0.5)).toBeNull()
    expect(lassoToPolygon([[0, 0], [50, 0], [100, 0]], 100, 100, 0.5)).toBeNull()
  })

  it('polygone uv → masque : la zone tracée est pleine', () => {
    const poly = lassoToPolygon([[10, 10], [90, 10], [90, 40], [10, 40]], 100, 50, 0.5)!
    const buf = rasterizeShapes([{ type: 'polygon', points: poly }], 100, 50, 0)
    expect(buf.data[25 * 100 + 50]).toBe(255)
    expect(buf.data[5 * 100 + 50]).toBe(0)
    expect(buf.data[25 * 100 + 95]).toBe(0)
  })

  it('poignées des sommets : seulement les polygones courts ; déplacement d’un sommet', () => {
    const long = Array.from({ length: MAX_HANDLES + 1 }, (_, i): Vec2 => [Math.cos(i), Math.sin(i)])
    const shapes = [
      { type: 'polygon' as const, points: [[0, 0], [1, 0], [1, 1]] as Vec2[] },
      { type: 'polygon' as const, points: long },
      { type: 'rect' as const, x: 0, y: 0, w: 1, h: 1 },
    ]
    expect(editablePolygons(shapes).map((e) => e.index)).toEqual([0])
    const p = { ...emptyProject(), masks: { m: { id: 'm', name: 'M', kind: 'vector' as const, feather: 0, shapes } } }
    const q = movePolygonPoint(p, 'm', 0, 2, [0.5, 0.5])
    const m = q.masks.m
    expect(m.kind === 'vector' && m.shapes[0]).toEqual({ type: 'polygon', points: [[0, 0], [1, 0], [0.5, 0.5]] })
    expect(movePolygonPoint(p, 'm', 2, 0, [0, 0])).toBe(p)
  })
})
