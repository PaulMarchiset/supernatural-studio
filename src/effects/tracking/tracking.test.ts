import { describe, expect, it } from 'vitest'
import { advancesFromWidths, ATLAS, GLYPH, GLYPHS, glslGlyphConstants } from './glyphs'
import { AGE_MAX, analysisGrid, featureArgs, glslLayoutConstants, MAX_ARCS, MAX_POINTS, ROWS, trackArgs, trackInfo } from './layout'

describe('analysisGrid', () => {
  it('grand côté fixe, proportions conservées', () => {
    expect(analysisGrid(6000, 4000)).toEqual([768, 512])
    expect(analysisGrid(1080, 1920)).toEqual([432, 768])
  })

  it('ne dépend que de l’image pleine résolution', () => {
    expect(analysisGrid(4032, 3024)).toEqual(analysisGrid(4032, 3024))
  })

  it('jamais plus grande que l’image, jamais dégénérée', () => {
    expect(analysisGrid(300, 200)).toEqual([300, 200])
    expect(analysisGrid(2, 1)).toEqual([8, 8])
  })
})

describe('featureArgs', () => {
  it('passe la taille de l’image pleine résolution (coordonnées affichées)', () => {
    expect(featureArgs(4032.4, 3024, 7)).toEqual({ maxPoints: MAX_POINTS, imageWidth: 4032, imageHeight: 3024, seed: 7 })
    expect(featureArgs(10, 10, -3).seed).toBe(0)
  })
})

describe('analyse vidéo', () => {
  it('ne retient qu’un résultat complet', () => {
    expect(trackInfo(null)).toBeNull()
    expect(trackInfo({ file: '', fps: 30 })).toBeNull()
    expect(trackInfo({ file: 'a.cfxt' })).toBeNull()
    expect(trackInfo({ file: 'a.cfxt', fps: 29.97, frames: 10 })).toEqual({ file: 'a.cfxt', fps: 29.97 })
  })

  it('arguments de lecture au temps courant', () => {
    expect(trackArgs({ file: 'a.cfxt', fps: 30 }, 1.5, 1080, 1920, 3)).toEqual({
      file: 'a.cfxt',
      fps: 30,
      time: 1.5,
      maxPoints: MAX_POINTS,
      imageWidth: 1080,
      imageHeight: 1920,
      seed: 3,
    })
  })
})

describe('glyphes', () => {
  it('les indices nommés pointent sur le bon caractère de l’atlas', () => {
    expect(GLYPHS[GLYPH.x]).toBe('x')
    expect(GLYPHS[GLYPH.y]).toBe('y')
    expect(GLYPHS[GLYPH.colon]).toBe(':')
    expect(GLYPHS[GLYPH.space]).toBe(' ')
    for (let d = 0; d < 10; d++) expect(GLYPHS[d]).toBe(String(d))
    expect(GLYPHS.length).toBeLessThanOrEqual(ATLAS.cells)
  })

  it('les glyphes tiennent dans leur cellule', () => {
    expect(ATLAS.baseline - ATLAS.font).toBeGreaterThanOrEqual(0)
    expect(ATLAS.baseline + 0.3 * ATLAS.font).toBeLessThanOrEqual(ATLAS.cell)
    expect(ATLAS.pad + ATLAS.font).toBeLessThanOrEqual(ATLAS.cell)
  })

  it('avances en em', () => {
    const adv = advancesFromWidths([40, 80, -3], 80)
    expect(adv.length).toBe(ATLAS.cells)
    expect([...adv.slice(0, 4)]).toEqual([0.5, 1, 0, 0])
  })

  it('constantes GLSL cohérentes avec le TS', () => {
    const g = glslGlyphConstants()
    expect(g).toContain(`const int G_X = ${GLYPH.x};`)
    expect(g).toContain(`const int G_SPACE = ${GLYPH.space};`)
    expect(g).toContain(`const float ATLAS_W = ${(ATLAS.cell * ATLAS.cells).toFixed(1)};`)
    expect(glslLayoutConstants()).toBe(
      `const int MAXP = ${MAX_POINTS};\nconst int MAX_ARCS = ${MAX_ARCS};\nconst int ROWS = ${ROWS};\nconst float AGE_MAX = ${AGE_MAX}.0;\n`,
    )
  })
})
