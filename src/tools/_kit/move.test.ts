import { describe, expect, it } from 'vitest'

import type { Vec2 } from '../../document/params'
import { createEffectLayer, createRegion, insertLayer, upsertAsset, upsertMask } from '../../document/ops'
import { emptyProject, type Mask, type Project } from '../../document/types'
import {
  arrowDelta,
  constrainDelta,
  insideMask,
  pointInPolygon,
  pointInShape,
  rasterShift,
  sampleMask,
  shiftBuffer,
  translateMaskFrom,
  translateShape,
} from './move'
import { decodeMask, encodeMask, rasterizeShapes } from './raster'

const vector = (shapes: Extract<Mask, { kind: 'vector' }>['shapes']): Mask => ({ id: 'm', name: 'M', kind: 'vector', feather: 0, shapes })

function rasterProject(): { p: Project; mask: Mask } {
  // Masque 20×10 : carré plein de x 2..5, y 2..5.
  const buf = { width: 20, height: 10, data: new Uint8Array(200) }
  for (let y = 2; y < 6; y++) for (let x = 2; x < 6; x++) buf.data[y * 20 + x] = 255
  const mask: Mask = { id: 'm', name: 'M', kind: 'raster', assetId: 'a' }
  return { p: upsertMask(upsertAsset(emptyProject(), encodeMask('a', buf)), mask), mask }
}

describe('déplacer un masque : inclusion', () => {
  it('polygone (enroulement non nul), rectangle, ellipse', () => {
    const tri: Vec2[] = [[0, 0], [1, 0], [0, 1]]
    expect(pointInPolygon(tri, 0.2, 0.2)).toBe(true)
    expect(pointInPolygon(tri, 0.8, 0.8)).toBe(false)
    // Étoile qui se recoupe : le centre (enroulement 2) est dedans, comme au remplissage.
    const star: Vec2[] = [0, 1, 2, 3, 4].map((i): Vec2 => [0.5 + 0.5 * Math.cos((i * 4 * Math.PI) / 5), 0.5 + 0.5 * Math.sin((i * 4 * Math.PI) / 5)])
    expect(pointInPolygon(star, 0.5, 0.5)).toBe(true)
    expect(pointInShape({ type: 'rect', x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 0.3, 0.4)).toBe(true)
    expect(pointInShape({ type: 'rect', x: 0.2, y: 0.2, w: 0.3, h: 0.3 }, 0.6, 0.4)).toBe(false)
    expect(pointInShape({ type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1 }, 0.65, 0.5)).toBe(true)
    expect(pointInShape({ type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.2, ry: 0.1 }, 0.5, 0.65)).toBe(false)
  })

  it('masque vectoriel : union des formes', () => {
    const m = vector([
      { type: 'rect', x: 0, y: 0, w: 0.2, h: 0.2 },
      { type: 'ellipse', cx: 0.8, cy: 0.8, rx: 0.1, ry: 0.1 },
    ])
    const p = emptyProject()
    expect(insideMask(p, m, [0.1, 0.1])).toBe(true)
    expect(insideMask(p, m, [0.8, 0.8])).toBe(true)
    expect(insideMask(p, m, [0.5, 0.5])).toBe(false)
    expect(insideMask(p, null, [0.1, 0.1])).toBe(false)
  })

  it('masque raster : valeur > 0,5 sous le point', () => {
    const { p, mask } = rasterProject()
    expect(insideMask(p, mask, [3.5 / 20, 3.5 / 10])).toBe(true)
    expect(insideMask(p, mask, [10 / 20, 5 / 10])).toBe(false)
    expect(insideMask(p, mask, [-0.1, 0.3])).toBe(false)
    const half = { width: 1, height: 1, data: Uint8Array.from([127]) }
    expect(sampleMask(half, 0.5, 0.5)).toBeLessThan(0.5)
  })

  it('région du menu « + » : son rectangle est sélectionnable', () => {
    const l = createEffectLayer('levels', 'Niveaux', {})
    const { project, groupId } = createRegion(insertLayer(emptyProject(), l), l.id)
    const g = project.layers.flatMap((x) => (x.kind === 'group' ? [x] : [])).find((x) => x.id === groupId)!
    expect(insideMask(project, project.masks[g.maskId!], [0.5, 0.5])).toBe(true)
    expect(insideMask(project, project.masks[g.maskId!], [0.1, 0.1])).toBe(false)
  })
})

describe('déplacer un masque : translation', () => {
  it('formes vectorielles : toutes décalées', () => {
    expect(translateShape({ type: 'rect', x: 0.1, y: 0.2, w: 0.3, h: 0.4 }, 0.1, -0.1)).toEqual({ type: 'rect', x: 0.2, y: 0.1, w: 0.3, h: 0.4 })
    expect(translateShape({ type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.1, ry: 0.2 }, 0.25, 0)).toMatchObject({ cx: 0.75, cy: 0.5, rx: 0.1 })
    expect(translateShape({ type: 'polygon', points: [[0, 0], [1, 1]] }, 0.5, 0.5)).toEqual({ type: 'polygon', points: [[0.5, 0.5], [1.5, 1.5]] })
    const m = vector([{ type: 'rect', x: 0, y: 0, w: 0.5, h: 0.5 }])
    const q = translateMaskFrom(upsertMask(emptyProject(), m), m, undefined, 0.25, 0.25)
    expect(q.masks.m).toMatchObject({ kind: 'vector', feather: 0, shapes: [{ type: 'rect', x: 0.25, y: 0.25 }] })
  })

  it('tampon raster : décalé, pixels sortis perdus, entrants à 0', () => {
    const buf = { width: 3, height: 2, data: Uint8Array.from([1, 2, 3, 4, 5, 6]) }
    expect(Array.from(shiftBuffer(buf, 1, 0).data)).toEqual([0, 1, 2, 0, 4, 5])
    expect(Array.from(shiftBuffer(buf, -1, 1).data)).toEqual([0, 0, 0, 2, 3, 0])
    expect(Array.from(shiftBuffer(buf, 5, 0).data)).toEqual([0, 0, 0, 0, 0, 0])
    expect(Array.from(shiftBuffer(buf, 0, 0).data)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('masque raster : nouvel asset décalé, repart toujours de l’original', () => {
    const { p, mask } = rasterProject()
    const orig = p.assets.a
    const q = translateMaskFrom(p, mask, orig, 5 / 20, 0)
    expect(q.assets.a).not.toBe(orig)
    expect(q.masks).toEqual(p.masks)
    const buf = decodeMask(q.assets.a)!
    expect(buf.data[3 * 20 + 3]).toBe(0)
    expect(buf.data[3 * 20 + 8]).toBe(255)
    // Depuis q mais avec l'original : pas d'accumulation ; retour à 0 = asset d'origine.
    const r = translateMaskFrom(q, mask, orig, 5 / 20, 0)
    expect(decodeMask(r.assets.a)!.data[3 * 20 + 13]).toBe(0)
    expect(translateMaskFrom(q, mask, orig, 0, 0).assets.a).toBe(orig)
  })

  it('arrondi raster : au moins 1 px pour les flèches', () => {
    expect(rasterShift(1 / 6192, 0, 2048, 1365)).toEqual([0, 0])
    expect(rasterShift(1 / 6192, -1 / 4128, 2048, 1365, true)).toEqual([1, -1])
    expect(rasterShift(10 / 6192, 0, 2048, 1365, true)).toEqual([3, 0])
  })

  it('Maj = axe dominant ; flèches = 1 px, Maj : 10 px', () => {
    expect(constrainDelta([10, 3], true)).toEqual([10, 0])
    expect(constrainDelta([2, -7], true)).toEqual([0, -7])
    expect(constrainDelta([2, -7], false)).toEqual([2, -7])
    expect(arrowDelta('ArrowLeft', false)).toEqual([-1, 0])
    expect(arrowDelta('ArrowDown', true)).toEqual([0, 10])
    expect(arrowDelta('a', false)).toBeNull()
  })

  it('le masque déplacé se rastérise au bon endroit', () => {
    const m = vector([{ type: 'rect', x: 0, y: 0, w: 0.25, h: 1 }])
    const q = translateMaskFrom(upsertMask(emptyProject(), m), m, undefined, 0.5, 0)
    const moved = q.masks.m
    if (moved.kind !== 'vector') throw new Error('vectoriel attendu')
    const buf = rasterizeShapes(moved.shapes, 8, 1, 0)
    expect(Array.from(buf.data)).toEqual([0, 0, 0, 0, 255, 255, 0, 0])
  })
})
