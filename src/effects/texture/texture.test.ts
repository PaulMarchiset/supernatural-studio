import { describe, expect, it } from 'vitest'

import { grainCell, reliefVisibility } from './texture'

describe('texture', () => {
  it('grain : taille réelle à l’export, amplitude moyennée en aperçu', () => {
    expect(grainCell(2, 1)).toEqual({ cell: 2, amplitude: 1 })
    expect(grainCell(1, 0.25)).toEqual({ cell: 1, amplitude: 0.25 })
    expect(grainCell(4, 0.5)).toEqual({ cell: 2, amplitude: 1 })
  })

  it('relief estompé quand le motif devient plus petit que le pixel', () => {
    expect(reliefVisibility(6, 1)).toBe(1)
    expect(reliefVisibility(6, 0.2)).toBe(0)
    const mid = reliefVisibility(6, 0.375)
    expect(mid).toBeGreaterThan(0)
    expect(mid).toBeLessThan(1)
  })
})
