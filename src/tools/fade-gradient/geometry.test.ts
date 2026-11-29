import { describe, expect, it } from 'vitest'

import { snapDirection } from './geometry'

describe('progression : Maj contraint à 45°', () => {
  it('horizontal, vertical et diagonale en pixels', () => {
    const h = snapDirection([0.5, 0.5], [0.9, 0.52], 100, 100)
    expect(h[1]).toBeCloseTo(0.5)
    const v = snapDirection([0.5, 0.5], [0.51, 0.1], 100, 100)
    expect(v[0]).toBeCloseTo(0.5)
    // Image 200×100 : une diagonale à 45° avance d'autant de px en x qu'en y.
    const d = snapDirection([0, 0], [0.3, 0.55], 200, 100)
    expect(d[0] * 200).toBeCloseTo(d[1] * 100)
  })

  it('longueur nulle : inchangé', () => {
    expect(snapDirection([0.2, 0.2], [0.2, 0.2], 10, 10)).toEqual([0.2, 0.2])
  })
})
