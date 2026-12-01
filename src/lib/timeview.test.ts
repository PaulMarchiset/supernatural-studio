import { describe, expect, it } from 'vitest'

import { frameWindow, panView, revealTime, toFraction, visibleRange, zoomView } from './timeview'

describe('zoom de la timeline', () => {
  it('sans zoom : toute la durée', () => {
    expect(visibleRange(null, 10, 30)).toEqual([0, 10])
  })

  it("zoom autour d'un instant qui reste en place", () => {
    const v = zoomView(null, 10, 30, 2, 2.5)!
    expect(v.end - v.start).toBeCloseTo(5, 9)
    // 2,5 s était à 25 % de la fenêtre, il y reste.
    expect(toFraction(2.5, visibleRange(v, 10, 30))).toBeCloseTo(0.25, 9)
    // Dézoomer jusqu'au bout : toute la durée (null).
    expect(zoomView(v, 10, 30, 0.1, 5)).toBeNull()
  })

  it('jamais moins de 8 trames, jamais hors de la durée', () => {
    const v = zoomView(null, 10, 25, 1000, 9.99)!
    expect(v.end - v.start).toBeCloseTo(8 / 25, 9)
    expect(v.end).toBeLessThanOrEqual(10)
    const p = panView(v, 10, 25, -100)!
    expect(p.start).toBe(0)
    expect(panView(null, 10, 25, 3)).toBeNull()
  })

  it('la lecture qui sort de la fenêtre tourne la page', () => {
    const v = { start: 0, end: 2 }
    expect(revealTime(v, 10, 30, 1)).toBe(v)
    expect(revealTime(v, 10, 30, 3)).toEqual({ start: 3, end: 5 })
    expect(revealTime({ start: 4, end: 6 }, 10, 30, 1)).toEqual({ start: 0, end: 2 })
    expect(revealTime({ start: 4, end: 6 }, 10, 30, 9.5)).toEqual({ start: 8, end: 10 })
  })

  it('fenêtre en trames', () => {
    expect(frameWindow(null, 10, 30)).toEqual([0, 299])
    expect(frameWindow({ start: 1, end: 2 }, 10, 30)).toEqual([30, 60])
    expect(frameWindow(null, 1 / 30, 30)).toEqual([0, 1])
  })
})
