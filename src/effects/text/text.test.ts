import { describe, expect, it } from 'vitest'

import { anchorIn, fontPx, layoutText, referencePx } from './layout'

describe('texte : mise en page', () => {
  it('taille en % de la hauteur, dessin au palier au-dessus', () => {
    expect(fontPx(10, 2000)).toBe(200)
    const r = referencePx(200)
    expect(r).toBeGreaterThanOrEqual(200)
    expect(r).toBeLessThan(200 * 1.2)
    expect(referencePx(5000)).toBe(1024)
  })

  it('lignes alignées dans la boîte, ancre selon l’alignement', () => {
    const measure = (s: string) => s.length * 10
    const l = layoutText('abc\na', 20, 1.5, 'droite', measure)
    expect(l.pad).toBe(6)
    expect(l.width).toBe(30 + 12)
    expect(l.height).toBe(2 * 30 + 12)
    expect(l.lines.map((x) => x.x)).toEqual([6, 26])
    expect(l.lines.map((x) => x.y)).toEqual([21, 51])
    expect(anchorIn(l, 'droite')).toEqual([36, 36])
    expect(anchorIn(layoutText('ab', 20, 1, 'centre', measure), 'centre')[0]).toBe(16)
    expect(anchorIn(layoutText('ab', 20, 1, 'gauche', measure), 'gauche')[0]).toBe(6)
  })
})
