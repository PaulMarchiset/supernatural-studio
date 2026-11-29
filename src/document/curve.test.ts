import { describe, expect, it } from 'vitest'

import { addCurvePoint, curveEvaluator, curveLut, isIdentityCurve, MIN_GAP, moveCurvePoint, normalizeCurve, removeCurvePoint } from './curve'
import { parseCube, lutToAsset } from './lut'
import { bytesFromBase64 } from '../lib/util'
import { halfToFloat } from '../lib/frame'

describe('courbe de tons', () => {
  it('diagonale par défaut et valeurs invalides', () => {
    expect(normalizeCurve(undefined)).toEqual([
      [0, 0],
      [1, 1],
    ])
    expect(normalizeCurve([[0.5, 2]])).toEqual([
      [0, 0],
      [0.5, 1],
    ])
    expect(normalizeCurve([[1, 1], [0, 0], [0, 0.2], 'x'])).toEqual([
      [0, 0],
      [1, 1],
    ])
    expect(isIdentityCurve([[0, 0], [0.5, 0.5], [1, 1]])).toBe(true)
    expect(isIdentityCurve([[0, 0.1], [1, 1]])).toBe(false)
  })

  it('la diagonale ne change rien ; la table passe par les points', () => {
    const lut = curveLut(undefined, 5)
    expect([...lut]).toEqual([0, 0.25, 0.5, 0.75, 1])
    const f = curveEvaluator([[0, 0], [0.25, 0.15], [0.75, 0.85], [1, 1]])
    expect(f(0.25)).toBeCloseTo(0.15)
    expect(f(0.75)).toBeCloseTo(0.85)
    expect(f(0.5)).toBeCloseTo(0.5)
  })

  it('monotone, sans dépassement entre deux points', () => {
    const pts: [number, number][] = [[0, 0], [0.3, 0.05], [0.35, 0.9], [1, 1]]
    const lut = curveLut(pts, 512)
    for (let i = 1; i < lut.length; i++) expect(lut[i]).toBeGreaterThanOrEqual(lut[i - 1] - 1e-6)
    expect(Math.max(...lut)).toBeLessThanOrEqual(1)
    expect(Math.min(...lut)).toBeGreaterThanOrEqual(0)
  })

  it('constante avant le premier point et après le dernier (point noir / blanc déplacés)', () => {
    const f = curveEvaluator([[0.2, 0.1], [0.8, 0.9]])
    expect(f(0)).toBeCloseTo(0.1)
    expect(f(1)).toBeCloseTo(0.9)
  })

  it('ajouter, déplacer entre les voisins, retirer', () => {
    const { points, index } = addCurvePoint(undefined, 0.5)
    expect(points).toHaveLength(3)
    expect(points[index]).toEqual([0.5, 0.5])
    const moved = moveCurvePoint(points, index, 2, 0.8)
    expect(moved[index][0]).toBeCloseTo(1 - MIN_GAP)
    expect(moved[index][1]).toBe(0.8)
    expect(removeCurvePoint(moved, index)).toHaveLength(2)
    expect(removeCurvePoint(removeCurvePoint(moved, index), 0)).toHaveLength(2)
  })
})

const cube = (size: number, f: (r: number, g: number, b: number) => [number, number, number], header = '') => {
  const lines = ['# test', 'TITLE "Essai"', `LUT_3D_SIZE ${size}`, header]
  for (let b = 0; b < size; b++)
    for (let g = 0; g < size; g++)
      for (let r = 0; r < size; r++) lines.push(f(r / (size - 1), g / (size - 1), b / (size - 1)).join(' '))
  return lines.join('\n')
}

describe('LUT .cube', () => {
  it('lit taille, titre et entrées (rouge le plus rapide)', () => {
    const lut = parseCube(cube(2, (r, g, b) => [r, g, b]))
    expect(lut.title).toBe('Essai')
    expect(lut.size).toBe(2)
    expect([...lut.data.slice(0, 6)]).toEqual([0, 0, 0, 1, 0, 0])
  })

  it('refuse les fichiers incomplets, 1D ou hors domaine', () => {
    expect(() => parseCube('LUT_3D_SIZE 2\n0 0 0')).toThrow(/incomplète/)
    expect(() => parseCube('LUT_1D_SIZE 16')).toThrow(/1D/)
    expect(() => parseCube(cube(2, (r, g, b) => [r, g, b], 'DOMAIN_MAX 2 2 2'))).toThrow(/Domaine/)
    expect(() => parseCube('0 0 0')).toThrow(/Taille/)
  })

  it('range les tranches de bleu côte à côte : texel (r + b·N, g)', () => {
    const asset = lutToAsset(parseCube(cube(3, (r, g, b) => [r, g, b])), 'Essai')
    expect(asset).toMatchObject({ width: 9, height: 3, channels: 4, format: 'f16', name: 'Essai' })
    const bytes = bytesFromBase64(asset.data)
    const half = new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
    const texel = (x: number, y: number) => [0, 1, 2].map((c) => halfToFloat(half[(y * 9 + x) * 4 + c]))
    // r = 1 (index 2), g = 0.5 (index 1), b = 1 (index 2) → x = 2 + 2·3, y = 1.
    expect(texel(8, 1)).toEqual([1, 0.5, 1])
    expect(texel(0, 0)).toEqual([0, 0, 0])
  })
})
