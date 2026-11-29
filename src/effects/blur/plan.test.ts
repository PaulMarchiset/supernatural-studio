import { describe, expect, it } from 'vitest'

import { gaussPlan, levelSize, MAX_LEVELS } from '../../shaderlib/pyramid'

import { directionalTaps } from './plan'

describe('flou gaussien : pyramide', () => {
  it('pas de réduction pour un petit rayon', () => {
    expect(gaussPlan(0)).toEqual({ levels: 0, sigma: 0 })
    const p = gaussPlan(2)
    expect(p.levels).toBe(0)
    expect(p.sigma).toBeCloseTo(2)
  })

  it('σ effectif conservé à tous les niveaux', () => {
    for (const s of [5, 12, 40, 150, 600]) {
      const p = gaussPlan(s)
      const scale = 2 ** p.levels
      expect(p.sigma).toBeGreaterThanOrEqual(2.5)
      expect(p.sigma).toBeLessThan(6.5)
      // σ niveau² + bruit de pyramide² = σ demandé²
      const total = Math.hypot(p.sigma * scale, p.levels > 0 ? 0.47 * scale : 0)
      expect(total).toBeCloseTo(s, 5)
    }
  })

  it('nombre de niveaux borné', () => {
    expect(gaussPlan(1e6).levels).toBe(MAX_LEVELS)
    expect(levelSize(1001, 3, 3)).toEqual([125, 1])
  })
})

describe('flou directionnel', () => {
  it('N² échantillons couvrent le déplacement', () => {
    for (const d of [0, 1, 10, 100, 255, 10000]) {
      const t = directionalTaps(d)
      expect(t.taps).toBeGreaterThanOrEqual(1)
      expect(t.taps).toBeLessThanOrEqual(16)
      if (d <= 256) expect(t.taps * t.taps).toBeGreaterThanOrEqual(d)
      expect(t.steps[0]).toBeCloseTo(1 / t.taps)
      expect(t.steps[1]).toBeCloseTo(1 / t.taps ** 2)
    }
  })
})
