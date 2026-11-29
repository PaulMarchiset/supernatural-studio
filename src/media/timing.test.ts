import { describe, expect, it } from 'vitest'

import { MAX_SKIP, planRead, startOffset, videoFrameIndex } from './timing'

describe('trame du fichier pour un temps du projet', () => {
  it('début de la découpe + temps, à la cadence du fichier', () => {
    expect(videoFrameIndex(0, 25, 0, 250)).toBe(0)
    expect(videoFrameIndex(1, 25, 0, 250)).toBe(25)
    expect(videoFrameIndex(1, 25, 2, 250)).toBe(75)
    // Autre cadence que le projet : 60 i/s.
    expect(videoFrameIndex(0.5, 60, 0, 600)).toBe(30)
    expect(startOffset(1.5, 30)).toBe(45)
  })

  it('bornée au fichier : la dernière image reste après la fin', () => {
    expect(videoFrameIndex(99, 25, 0, 250)).toBe(249)
    expect(videoFrameIndex(-1, 25, 0, 250)).toBe(0)
    expect(videoFrameIndex(3, 25, 0, 0)).toBe(0)
  })
})

describe('choix de lecture', () => {
  it('garde, lit la suivante, saute un peu, repositionne', () => {
    expect(planRead(10, 11, 10)).toEqual({ kind: 'keep' })
    expect(planRead(11, 11, 10)).toEqual({ kind: 'next' })
    expect(planRead(14, 11, 10)).toEqual({ kind: 'next', skipTo: 14 })
    expect(planRead(5, 11, 10)).toEqual({ kind: 'seek' })
    expect(planRead(11 + MAX_SKIP + 1, 11, 10)).toEqual({ kind: 'seek' })
    expect(planRead(0, -1, -1)).toEqual({ kind: 'seek' })
  })
})
