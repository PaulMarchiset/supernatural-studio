import { describe, expect, it } from 'vitest'

import type { PassContext } from '../contract'
import { cameraOffset, MAX_SCALE, MIN_SCALE, zoomScale, zoomUniforms } from './zoom'

const ctx = {
  width: 100,
  height: 100,
  inputWidth: 100,
  inputHeight: 100,
  imageWidth: 100,
  imageHeight: 100,
  pxScale: 1,
  time: 2,
  frame: 60,
  fps: 30,
  duration: 5,
  iteration: 0,
  exporting: false,
} as PassContext

describe('zoom', () => {
  it('zoom fixe, puis continu', () => {
    expect(zoomScale(100, 0, 3)).toBe(1)
    expect(zoomScale(200, 0, 3)).toBe(2)
    // +100 %/s : double chaque seconde.
    expect(zoomScale(100, 100, 2)).toBeCloseTo(4, 9)
    expect(zoomScale(100, -50, 1)).toBeCloseTo(0.5, 9)
  })

  it('position : % de la largeur et de la hauteur', () => {
    expect(cameraOffset(50, -25, { imageWidth: 4000, imageHeight: 2000 })).toEqual([2000, -500])
    expect(zoomUniforms({ x: 10 }, ctx).u_offset).toEqual([10, 0])
  })

  it('bornes', () => {
    expect(zoomScale(0, 0, 0)).toBe(MIN_SCALE)
    expect(zoomScale(100, 500, 100)).toBe(MAX_SCALE)
  })

  it('uniforms : temps de lecture + décalage, ou décalage seul', () => {
    const u = zoomUniforms({ zoom: 100, vitesse: 100, temps: 1, lecture: true, rotation: 90, flou: 25 }, ctx)
    expect(u.u_scale).toBeCloseTo(8, 9)
    expect(u.u_angleRad).toBeCloseTo(Math.PI / 2, 9)
    expect(u.u_blur).toBe(0.25)
    expect(zoomUniforms({ zoom: 100, vitesse: 100, temps: 1, lecture: false }, ctx).u_scale).toBeCloseTo(2, 9)
  })
})
