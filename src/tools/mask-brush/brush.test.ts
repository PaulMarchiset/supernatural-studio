import { describe, expect, it } from 'vitest'

import { brushRadius, dabAlpha, imageToMask, spacingFor, stampDab, stepHardness, stepSize, strokeSegment } from './brush'
import { decodeMask, filledMask } from '../_kit/raster'
import { resolveTarget, writeRaster } from '../_kit/region'
import { createEffectLayer, findLayer, insertLayer } from '../../document/ops'
import { emptyProject } from '../../document/types'

describe('pinceau de masque', () => {
  it('profil : plein jusqu’à la dureté, nul au bord, décroissant', () => {
    expect(dabAlpha(0, 0.5)).toBe(1)
    expect(dabAlpha(0.5, 0.5)).toBe(1)
    expect(dabAlpha(1, 0.5)).toBe(0)
    expect(dabAlpha(0.75, 0.5)).toBeCloseTo(0.5, 5)
    expect(dabAlpha(0.6, 0)).toBeGreaterThan(dabAlpha(0.7, 0))
  })

  it('coordonnées image → masque, rayon en pixels du masque', () => {
    expect(imageToMask([3096, 2064], 6192, 4128, 2048, 1365)).toEqual([1024, 682.5])
    expect(brushRadius(120, 6192, 2048)).toBeCloseTo((60 * 2048) / 6192, 6)
    expect(brushRadius(100, 1000, 1000, 0.5)).toBe(25)
    expect(brushRadius(0.1, 1000, 100)).toBe(0.5)
  })

  it('touche dure : disque plein de la bonne aire, centre à 255', () => {
    const buf = filledMask(64, 64, 0)
    stampDab(buf, 32, 32, 10, 1, false)
    expect(buf.data[32 * 64 + 32]).toBe(255)
    expect(buf.data[32 * 64 + 50]).toBe(0)
    const area = buf.data.reduce((s, v) => s + v / 255, 0)
    expect(area / (Math.PI * 100)).toBeCloseTo(1, 1)
  })

  it('repasser ne cumule pas (max) ; la gomme creuse (min)', () => {
    const buf = filledMask(32, 32, 0)
    stampDab(buf, 16, 16, 8, 0, false)
    const once = buf.data.slice()
    stampDab(buf, 16, 16, 8, 0, false)
    expect(Array.from(buf.data)).toEqual(Array.from(once))
    const full = filledMask(32, 32, 255)
    stampDab(full, 16, 16, 8, 1, true)
    expect(full.data[16 * 32 + 16]).toBe(0)
    expect(full.data[0]).toBe(255)
  })

  it('segment : touches régulières, trait continu, report de distance', () => {
    const buf = filledMask(100, 20, 0)
    stampDab(buf, 10, 10, 3, 1, false)
    const carry = strokeSegment(buf, [10, 10], [90, 10], 3, 1, false, 0)
    for (let x = 10; x <= 90; x++) expect(buf.data[10 * 100 + x]).toBe(255)
    expect(carry).toBeGreaterThanOrEqual(0)
    expect(carry).toBeLessThan(spacingFor(3))
    // Segment plus court que l'espacement : aucune touche, la distance s'accumule.
    const b2 = filledMask(10, 10, 0)
    expect(strokeSegment(b2, [5, 5], [5.1, 5], 10, 1, false, 0)).toBeCloseTo(0.1, 6)
    expect(b2.data.every((v) => v === 0)).toBe(true)
  })

  it('[ ] : taille par pas de 20 % (≥ 1 px) bornée ; Maj : dureté par 10 %', () => {
    expect(stepSize(100, 1)).toBe(120)
    expect(stepSize(120, -1)).toBe(100)
    expect(stepSize(2, 1)).toBe(3)
    expect(stepSize(2, -1)).toBe(1)
    expect(stepSize(1, -1)).toBe(1)
    expect(stepSize(1900, 1)).toBe(2000)
    expect(stepHardness(60, 1)).toBe(70)
    expect(stepHardness(63, -1)).toBe(50)
    expect(stepHardness(100, 1)).toBe(100)
    expect(stepHardness(0, -1)).toBe(0)
  })

  it('touches au bord : découpées sans erreur', () => {
    const buf = filledMask(8, 8, 0)
    stampDab(buf, -1, -1, 4, 1, false)
    expect(buf.data[0]).toBe(255)
    expect(buf.data[7 * 8 + 7]).toBe(0)
  })

  it('écrit un masque raster u8 et l’assigne au calque actif', () => {
    const l = createEffectLayer('levels', 'Niveaux', {})
    const p = insertLayer(emptyProject(), l)
    const t = resolveTarget(p, l.id, false)
    const buf = filledMask(4, 2, 0)
    stampDab(buf, 0, 0, 1.5, 1, false)
    const q = writeRaster(t.project, t, buf)
    const m = q.masks[t.maskId]
    expect(findLayer(q.layers, l.id)!.maskId).toBe(t.maskId)
    if (m.kind !== 'raster') throw new Error('raster attendu')
    const a = q.assets[m.assetId]
    expect(a).toMatchObject({ width: 4, height: 2, channels: 1, format: 'u8' })
    expect(Array.from(decodeMask({ ...a })!.data)).toEqual(Array.from(buf.data))
    // Nouvel objet à chaque écriture (le moteur met en cache par identité).
    const r = writeRaster(q, { ...t, mask: m }, filledMask(4, 2, 255))
    expect(r.assets[m.assetId]).not.toBe(a)
    expect(Object.keys(r.assets)).toHaveLength(1)
  })
})
