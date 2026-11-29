import { describe, expect, it } from 'vitest'

import type { Vec2 } from '../../document/params'
import { constrainAxis, hitHandle, normalizeDegrees, ROTATE_OFFSET, rotationFromDrag, rotationHandle, scaleCursor, scaleFromDrag } from './geometry'

const square: Vec2[] = [
  [100, 100],
  [300, 100],
  [300, 300],
  [100, 300],
]

describe('outil de placement', () => {
  it('poignée de rotation au-dessus du bord haut', () => {
    expect(rotationHandle(square)).toEqual([200, 100 - ROTATE_OFFSET])
  })

  it('trouve la poignée sous le pointeur', () => {
    expect(hitHandle(square, [302, 298])).toEqual({ kind: 'scale', corner: 2 })
    expect(hitHandle(square, [200, 100 - ROTATE_OFFSET + 3])).toEqual({ kind: 'rotate' })
    expect(hitHandle(square, [200, 200])).toEqual({ kind: 'move' })
    expect(hitHandle(square, [900, 900])).toEqual({ kind: 'move' })
  })

  it('échelle : rapport des distances au centre', () => {
    expect(scaleFromDrag([200, 200], [300, 300], [400, 400], 1)).toBeCloseTo(2)
    expect(scaleFromDrag([200, 200], [300, 300], [250, 250], 1.5)).toBeCloseTo(0.75)
    expect(scaleFromDrag([200, 200], [200, 200], [400, 400], 1.2)).toBe(1.2)
  })

  it('rotation : angle balayé autour du centre, pas de 15° avec Maj', () => {
    expect(rotationFromDrag([0, 0], [10, 0], [0, 10], 0)).toBeCloseTo(90)
    expect(rotationFromDrag([0, 0], [10, 0], [10, 3], 0, 15)).toBe(15)
    expect(rotationFromDrag([0, 0], [10, 0], [-10, -1], 170)).toBeCloseTo(normalizeDegrees(170 + 180 + 5.71), 1)
  })

  it('ramène les angles dans ]-180, 180]', () => {
    expect(normalizeDegrees(190)).toBe(-170)
    expect(normalizeDegrees(-180)).toBe(180)
    expect(normalizeDegrees(540)).toBe(180)
  })

  it('Maj garde l’axe dominant ; curseurs selon la diagonale', () => {
    expect(constrainAxis([10, 3], true)).toEqual([10, 0])
    expect(constrainAxis([2, -9], true)).toEqual([0, -9])
    expect(constrainAxis([2, -9], false)).toEqual([2, -9])
    expect(scaleCursor([200, 200], [100, 100])).toBe('nwse-resize')
    expect(scaleCursor([200, 200], [300, 100])).toBe('nesw-resize')
  })
})
