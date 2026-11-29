import { describe, expect, it } from 'vitest'

import { angleOf, axes, clipLine, slideAlongNormal, snapAngle } from './geometry'

describe("ligne d'étirement", () => {
  it('angles et pas de 15°', () => {
    expect(angleOf([0, 0], [10, 0])).toBe(0)
    expect(angleOf([0, 0], [0, 10])).toBe(90)
    expect(snapAngle(22)).toBe(15)
    expect(snapAngle(179)).toBe(180 - 360)
  })

  it('normale vers le bas pour une ligne horizontale', () => {
    const { n } = axes(0)
    expect(n[0]).toBeCloseTo(0)
    expect(n[1]).toBeCloseTo(1)
  })

  it('glisse seulement perpendiculairement à la ligne', () => {
    const o = slideAlongNormal([50, 50], [30, 20], 0)
    expect(o[0]).toBeCloseTo(50)
    expect(o[1]).toBeCloseTo(70)
  })

  it("coupe la ligne au cadre de l'image", () => {
    const seg = clipLine([50, 20], 0, 100, 80)!
    expect(seg[0]).toEqual([0, 20])
    expect(seg[1]).toEqual([100, 20])
    const diag = clipLine([50, 50], 45, 100, 100)!
    expect(diag[0][0]).toBeCloseTo(0)
    expect(diag[1][1]).toBeCloseTo(100)
    expect(clipLine([50, 150], 0, 100, 100)).toBeNull()
  })
})
