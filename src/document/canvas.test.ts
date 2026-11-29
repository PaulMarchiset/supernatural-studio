import { describe, expect, it } from 'vitest'

import { setKeyframe } from './animation'
import {
  applyAffine,
  baseScale,
  cmToPx,
  createCanvas,
  defaultPlacement,
  invertAffine,
  mediaCorners,
  normalizeCanvas,
  placementMatrix,
  pxToCm,
  renderSize,
  resetPlacement,
  resolvePlacement,
  setCanvas,
  setPlacement,
  setPlacementFit,
  type ResolvedPlacement,
} from './canvas'
import { addMediaLayer, findMediaLayer } from './media'
import { PROJECT_FORMAT, parseProject, serializeProject } from './serialize'
import { emptyProject, type MediaSource, type Project } from './types'

const photo: MediaSource = { kind: 'image', path: 'C:/p.jpg', raw: false, develop: { exposure: 0, temperature: 0, tint: 0 } }

/** Projet à canevas avec un calque média ; renvoie aussi son identifiant. */
function withMedia(canvas = createCanvas({ width: 1080, height: 1080, preset: 'square' })): { p: Project; id: string } {
  const r = addMediaLayer(setCanvas(emptyProject(), canvas), photo, null)
  return { p: r.project, id: r.layerId }
}

const pl = (over: Partial<ResolvedPlacement> = {}): ResolvedPlacement => ({ fit: 'fill', x: 0, y: 0, scale: 1, rotation: 0, ...over })
const close = (a: [number, number], b: [number, number]) => {
  expect(a[0]).toBeCloseTo(b[0], 6)
  expect(a[1]).toBeCloseTo(b[1], 6)
}

describe('canevas : remplir / ajuster', () => {
  it('remplir couvre tout le canevas, ajuster contient tout le média', () => {
    // Photo 6000×4000 (3:2) sur un carré 1080.
    expect(baseScale('fill', 6000, 4000, 1080, 1080)).toBeCloseTo(1080 / 4000)
    expect(baseScale('fit', 6000, 4000, 1080, 1080)).toBeCloseTo(1080 / 6000)
  })

  it('remplir : le média déborde sur un axe et touche les bords sur l’autre', () => {
    const c = mediaCorners(1080, 1350, 6000, 4000, pl())
    // Hauteur exacte, largeur rognée de part et d'autre, centrée.
    close(c[0], [540 - (6000 * 1350) / 4000 / 2, 0])
    close(c[2], [540 + (6000 * 1350) / 4000 / 2, 1350])
  })

  it('ajuster : le média entier est centré avec du fond autour', () => {
    const c = mediaCorners(1080, 1920, 1920, 1080, pl({ fit: 'fit' }))
    const h = (1080 * 1080) / 1920
    close(c[0], [0, 960 - h / 2])
    close(c[2], [1080, 960 + h / 2])
  })
})

describe('canevas : transformations', () => {
  it('position : décale le centre du média en pixels du canevas', () => {
    const m = placementMatrix(1080, 1080, 1000, 1000, pl({ x: 100, y: -50 }))
    close(applyAffine(m, 500, 500), [640, 490])
  })

  it('échelle : multiplie la taille de base autour du centre', () => {
    const c = mediaCorners(1080, 1080, 1000, 1000, pl({ scale: 2 }))
    close(c[0], [-540, -540])
    close(c[2], [1620, 1620])
  })

  it('rotation : sens horaire à l’écran (y vers le bas)', () => {
    const m = placementMatrix(1000, 1000, 1000, 1000, pl({ rotation: 90 }))
    // Le milieu du bord haut du média passe à droite du centre.
    close(applyAffine(m, 500, 0), [1000, 500])
    close(applyAffine(m, 500, 500), [500, 500])
  })

  it('l’inverse ramène un point du canevas dans le média', () => {
    const m = placementMatrix(1080, 1350, 4000, 3000, pl({ x: 33, y: -12, scale: 1.7, rotation: 23 }))
    const inv = invertAffine(m)
    const p = applyAffine(m, 1234, 567)
    close(applyAffine(inv, p[0], p[1]), [1234, 567])
  })

  it('les valeurs animées sont interpolées au temps donné', () => {
    const placement = { ...defaultPlacement(), scale: setKeyframe(setKeyframe(1, 0, 1), 2, 2) as never }
    expect(resolvePlacement(placement, 1).scale).toBeCloseTo(1.5)
  })
})

describe('canevas : unités et rendu', () => {
  it('convertit cm ⇄ px selon le dpi', () => {
    expect(cmToPx(2.54, 300)).toBe(300)
    expect(cmToPx(21, 300)).toBe(2480)
    expect(pxToCm(300, 300)).toBeCloseTo(2.54)
  })

  it('aperçu réduit, export en pleine taille', () => {
    expect(renderSize(1080, 1920, 1280)).toEqual([720, 1280])
    expect(renderSize(1080, 1920, 2560)).toEqual([1080, 1920])
    expect(renderSize(1080, 1920)).toEqual([1080, 1920])
  })

  it('borne la taille du canevas', () => {
    const c = createCanvas({ width: 0, height: 99999 })
    expect(c.width).toBe(1)
    expect(c.height).toBe(16384)
  })
})

describe('placement des calques média', () => {
  it('écrit le placement (image-clé si animé), change le mode, réinitialise', () => {
    let { p, id } = withMedia()
    const pl = () => findMediaLayer(p, id)!.placement
    p = setPlacement(p, id, { x: 10, rotation: 5 }, 0)
    expect(pl().x).toBe(10)
    p = { ...p, layers: p.layers.map((l) => (l.kind === 'media' ? { ...l, placement: { ...l.placement, y: setKeyframe(0, 0, 0) as never } } : l)) }
    p = setPlacement(p, id, { y: 40 }, 1)
    expect(resolvePlacement(pl(), 0.5).y).toBeCloseTo(20)
    p = setPlacementFit(p, id, 'fit')
    expect(pl().fit).toBe('fit')
    p = resetPlacement(p, id)
    expect(pl()).toEqual({ fit: 'fit', x: 0, y: 0, scale: 1, rotation: 0 })
  })

  it('un nouveau média prend le remplir / ajuster du canevas', () => {
    const { p, id } = withMedia(createCanvas({ width: 1080, height: 1350, fit: 'fit' }))
    expect(findMediaLayer(p, id)!.placement.fit).toBe('fit')
  })

  it('un calque inconnu ou qui n’est pas un média ne change rien', () => {
    const { p } = withMedia()
    expect(setPlacement(p, 'absent', { x: 1 }, 0)).toBe(p)
    expect(setPlacementFit(p, 'absent', 'fit')).toBe(p)
  })
})

describe('canevas : fichiers projet', () => {
  it('un ancien projet (v1, sans canevas) s’ouvre à la taille du média', () => {
    const v1 = JSON.stringify({
      format: PROJECT_FORMAT,
      version: 1,
      savedAt: '2026-11-01T00:00:00Z',
      project: { name: 'Ancien', source: { kind: 'none' }, layers: [], masks: {}, assets: {}, timeline: { duration: 5, fps: 30 } },
    })
    const p = parseProject(v1)
    expect(p.canvas).toBeNull()
    expect(p.layers).toEqual([])
    expect(p.name).toBe('Ancien')
  })

  it('enregistre et relit le canevas et le placement', () => {
    let { p, id } = withMedia(createCanvas({ width: 1080, height: 1350, preset: 'portrait', background: '#ffffff', fit: 'fit' }))
    p = setPlacement(p, id, { x: -20, scale: 1.25 }, 0)
    const back = parseProject(serializeProject(p))
    expect(back.canvas).toEqual(p.canvas)
    expect(back.layers).toEqual(p.layers)
    expect(JSON.parse(serializeProject(p)).version).toBe(3)
  })

  it('complète un canevas incomplet et rejette un canevas invalide', () => {
    expect(normalizeCanvas({ width: 1080, height: 1080 })).toEqual({
      width: 1080,
      height: 1080,
      background: '#000000',
      preset: 'custom',
      fit: 'fill',
    })
    // v2 : le mode venait du placement de l'unique média.
    expect(normalizeCanvas({ width: 1080, height: 1080, background: 'rouge', placement: { fit: 'fit', x: 'a' } })?.fit).toBe('fit')
    expect(normalizeCanvas({ width: 0, height: 1080 })).toBeNull()
    expect(normalizeCanvas(undefined)).toBeNull()
    expect(normalizeCanvas({ width: 2000, height: 1000, dpi: 300 })?.dpi).toBe(300)
  })
})
