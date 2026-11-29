import { describe, expect, it } from 'vitest'
import { MAX_TILES, tileGrid } from './grid'

describe('tileGrid', () => {
  it('nombre de tuiles : colonnes fixées, lignes au prorata (tuiles presque carrées)', () => {
    expect(tileGrid(1280, 1277, 'count', 24, 0)).toEqual([24, 24])
    expect(tileGrid(6000, 4000, 'count', 30, 0)).toEqual([30, 20])
    expect(tileGrid(1080, 1920, 'count', 9, 0)).toEqual([9, 16])
  })

  it('taille de tuile : environ tileSize px', () => {
    expect(tileGrid(6000, 4000, 'size', 0, 100)).toEqual([60, 40])
    expect(tileGrid(1000, 990, 'size', 0, 48)).toEqual([21, 21])
  })

  it('même grille quelle que soit la résolution de rendu (ne lit que l’image pleine résolution)', () => {
    const a = tileGrid(4032, 3024, 'size', 0, 37)
    const b = tileGrid(4032, 3024, 'size', 0, 37)
    expect(a).toEqual(b)
  })

  it('borne la grille', () => {
    expect(tileGrid(100, 100, 'count', 0, 0)).toEqual([1, 1])
    expect(tileGrid(100, 100, 'count', Number.NaN, 0)).toEqual([1, 1])
    expect(tileGrid(100000, 100, 'size', 0, 1)[0]).toBe(MAX_TILES)
    expect(tileGrid(10, 10, 'size', 0, 500)).toEqual([1, 1])
  })
})
