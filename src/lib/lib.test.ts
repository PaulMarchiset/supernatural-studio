import { describe, expect, it } from 'vitest'

import { hexToLinear, hexToOklch, linearToHex, oklchToHex } from './color'
import { floatToHalf, frameElementCount, halfToFloat, packFrame, unpackFrame } from './frame'
import { makeView } from './view'

describe('color', () => {
  it('aller-retour hex ⇄ linéaire ⇄ OKLCh', () => {
    for (const hex of ['#000000', '#ffffff', '#ff7a3d', '#123456']) {
      expect(linearToHex(hexToLinear(hex))).toBe(hex)
      expect(oklchToHex(hexToOklch(hex)).hex).toBe(hex)
    }
  })
  it('réduit la chroma hors gamut', () => {
    const r = oklchToHex([0.7, 0.4, 150])
    expect(r.clipped).toBe(true)
  })
})

describe('frame', () => {
  it('float16', () => {
    for (const v of [0, 1, -2, 0.5, 0.18, 1000]) expect(halfToFloat(floatToHalf(v))).toBeCloseTo(v, 2)
  })
  it('pack / unpack CFX1', () => {
    const data = new Uint16Array([1, 2, 3, 4, 5, 6, 7, 8])
    const f = unpackFrame(packFrame({ width: 2, height: 1, dtype: 'u16', colorSpace: 'srgb', data }, { a: 1 }).buffer as ArrayBuffer)
    expect([...f.data]).toEqual([...data])
    expect(f.meta).toEqual({ a: 1 })
  })
  it('trame vidéo yuv420p : plans Y + U + V', () => {
    // 5×3 → Y 15, U et V 3×2 chacun.
    expect(frameElementCount({ width: 5, height: 3, layout: 'yuv420p' })).toBe(27)
    const data = new Uint8Array(27).map((_, i) => i)
    const packed = packFrame({ width: 5, height: 3, dtype: 'u8', colorSpace: 'srgb', layout: 'yuv420p', data }, { matrix: 'bt709' })
    const f = unpackFrame(packed.buffer as ArrayBuffer)
    expect(f.layout).toBe('yuv420p')
    expect(f.data.length).toBe(27)
    expect(f.data[26]).toBe(26)
    expect(f.meta?.matrix).toBe('bt709')
  })
})

describe('view', () => {
  it('écran ⇄ image', () => {
    const v = makeView({ viewWidth: 800, viewHeight: 600, imageWidth: 4000, imageHeight: 3000, zoom: 0.5, panX: 10, panY: -20, fit: false })
    const [sx, sy] = v.imageToScreen(1234, 567)
    const [ix, iy] = v.screenToImage(sx, sy)
    expect(ix).toBeCloseTo(1234)
    expect(iy).toBeCloseTo(567)
  })
})
