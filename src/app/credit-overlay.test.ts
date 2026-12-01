import { describe, expect, it } from 'vitest'

import type { PixelFrame } from '../lib/frame'
import { applyCreditMask, creditFontSize, type CreditMask } from './credit-overlay'

const mask: CreditMask = { x: 1, y: 0, w: 2, h: 1, alpha: new Float32Array([1, 0.5]) }

function frame(dtype: 'u8' | 'u16' | 'f32', fill: number): PixelFrame {
  const n = 3 * 1 * 4
  const data = dtype === 'u8' ? new Uint8Array(n) : dtype === 'u16' ? new Uint16Array(n) : new Float32Array(n)
  data.fill(fill)
  return { width: 3, height: 1, dtype, colorSpace: dtype === 'f32' ? 'linear' : 'srgb', data } as PixelFrame
}

describe('crédit incrusté', () => {
  it('taille du texte proportionnelle au petit côté', () => {
    expect(creditFontSize(4000, 3000)).toBe(72)
    expect(creditFontSize(200, 100)).toBe(10)
  })

  it('blanc mélangé selon la couverture et l’opacité, hors du texte intact', () => {
    const f = frame('u8', 0)
    applyCreditMask(f, mask, 1)
    expect(Array.from(f.data.slice(0, 4))).toEqual([0, 0, 0, 0])
    expect(Array.from(f.data.slice(4, 8))).toEqual([255, 255, 255, 255])
    expect(f.data[8]).toBe(127)

    const g = frame('u16', 0)
    applyCreditMask(g, mask, 0.5)
    expect(g.data[4]).toBe(32767)

    const h = frame('f32', 0.2)
    applyCreditMask(h, mask, 1)
    expect(h.data[4]).toBeCloseTo(1, 6)
    expect(h.data[8]).toBeCloseTo(0.6, 6)
  })
})
