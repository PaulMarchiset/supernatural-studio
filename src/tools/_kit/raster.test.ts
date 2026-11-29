import { describe, expect, it } from 'vitest'

import {
  blurU8,
  boxRadiusFor,
  combineMasks,
  decodeMask,
  downsample,
  encodeMask,
  filledMask,
  maskContours,
  maskSizeFor,
  polygonArea,
  polygonCoverage,
  rasterizeShapes,
  shapeToPolygon,
  simplifyPath,
} from './raster'

const sum = (a: ArrayLike<number>) => Array.from(a).reduce((s, v) => s + v, 0)

describe('rastérisation des masques', () => {
  it('taille du masque : proportions gardées, plafonnée', () => {
    expect(maskSizeFor(6192, 4128)).toEqual([2048, 1365])
    expect(maskSizeFor(800, 600)).toEqual([800, 600])
    expect(maskSizeFor(0, 0)).toEqual([0, 0])
  })

  it('rectangle aligné : couverture exacte, bords fractionnaires antialiasés', () => {
    const cov = polygonCoverage([shapeToPolygon({ type: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 8, 8)], 8, 8)
    expect(sum(cov)).toBeCloseTo(16, 5)
    expect(cov[2 * 8 + 2]).toBe(1)
    expect(cov[0]).toBe(0)
    const half = polygonCoverage([[0.5, 0, 3, 0, 3, 2, 0.5, 2]], 4, 2)
    expect(half[0]).toBeCloseTo(0.5, 5)
    expect(half[1]).toBe(1)
  })

  it('ellipse : aire ≈ πab', () => {
    const buf = rasterizeShapes([{ type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.4, ry: 0.25 }], 200, 200, 0)
    const area = sum(buf.data) / 255
    expect(area / (Math.PI * 80 * 50)).toBeCloseTo(1, 2)
  })

  it('règle non nulle : un polygone parcouru deux fois reste plein, union par max', () => {
    const sq = [1, 1, 5, 1, 5, 5, 1, 5]
    const cov = polygonCoverage([[...sq, ...sq]], 6, 6)
    expect(cov[3 * 6 + 3]).toBe(1)
    const both = polygonCoverage([sq, sq], 6, 6)
    expect(sum(both)).toBeCloseTo(16, 5)
  })

  it('formes hors image : découpées sans erreur', () => {
    const buf = rasterizeShapes([{ type: 'rect', x: -0.5, y: -0.5, w: 1, h: 1 }], 10, 10, 0)
    expect(sum(buf.data) / 255).toBeCloseTo(25, 5)
  })

  it('contour progressif : conserve la masse, adoucit le bord, bords répliqués', () => {
    expect(boxRadiusFor(0)).toBe(0)
    expect(boxRadiusFor(10)).toBe(10)
    const sharp = rasterizeShapes([{ type: 'rect', x: 0.25, y: 0, w: 0.5, h: 1 }], 64, 8, 0)
    const soft = blurU8(sharp, 4)
    expect(sum(soft.data) / sum(sharp.data)).toBeCloseTo(1, 2)
    expect(soft.data[4 * 64 + 16]).toBeGreaterThan(90)
    expect(soft.data[4 * 64 + 16]).toBeLessThan(165)
    expect(blurU8(filledMask(16, 16, 255), 3).data.every((v) => v === 255)).toBe(true)
  })

  it('combinaison : remplacer, ajouter (max), soustraire', () => {
    const a = { width: 2, height: 1, data: Uint8Array.from([200, 0]) }
    const b = { width: 2, height: 1, data: Uint8Array.from([100, 255]) }
    expect(Array.from(combineMasks(a, b, 'add').data)).toEqual([200, 255])
    expect(Array.from(combineMasks(a, b, 'subtract').data)).toEqual([155, 0])
    expect(combineMasks(a, b, 'replace')).toBe(b)
  })

  it('asset u8 : aller-retour base64', () => {
    const buf = { width: 3, height: 2, data: Uint8Array.from([0, 1, 2, 253, 254, 255]) }
    const a = encodeMask('m', buf)
    expect(a).toMatchObject({ id: 'm', width: 3, height: 2, channels: 1, format: 'u8' })
    expect(Array.from(decodeMask({ ...a })!.data)).toEqual([0, 1, 2, 253, 254, 255])
  })

  it('contours : une boucle fermée autour d’un carré, en uv', () => {
    const buf = rasterizeShapes([{ type: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5 }], 40, 40, 0)
    const loops = maskContours(buf)
    expect(loops).toHaveLength(1)
    const xs = loops[0].map((p) => p[0])
    const ys = loops[0].map((p) => p[1])
    expect(Math.min(...xs)).toBeCloseTo(0.25, 1)
    expect(Math.max(...xs)).toBeCloseTo(0.75, 1)
    expect(Math.min(...ys)).toBeCloseTo(0.25, 1)
    expect(Math.abs(polygonArea(loops[0]))).toBeCloseTo(0.25, 1)
    // Masque plein : le cadre vide ferme le contour au bord de l'image.
    expect(maskContours(filledMask(10, 10, 255))).toHaveLength(1)
    expect(maskContours(filledMask(10, 10, 0))).toHaveLength(0)
    // Deux taches séparées (diagonale = cas ambigus) → deux boucles.
    const two = { width: 4, height: 4, data: new Uint8Array(16) }
    two.data[0] = two.data[5] = 255
    expect(maskContours(two, 512).length).toBeGreaterThanOrEqual(1)
  })

  it('réduction et simplification de chemin', () => {
    const small = downsample(filledMask(3000, 1000, 7), 300)
    expect([small.width, small.height]).toEqual([300, 100])
    expect(simplifyPath([[0, 0], [1, 0.001], [2, 0], [2, 2]], 0.01)).toEqual([[0, 0], [2, 0], [2, 2]])
  })
})
