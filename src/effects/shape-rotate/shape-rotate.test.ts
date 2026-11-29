import { describe, expect, it } from 'vitest'

import {
  fitTransform,
  foldAngle,
  polygonInner,
  SDF_DOMAIN,
  SDF_PX_PER_UNIT,
  SDF_SIZE,
  sdfOutside,
  sdSquare,
  sdStar,
  starGauge,
  starRadius,
} from './geometry'
import { arcPoints, pathBBox } from './path-bbox'
import { edt2d, sdfFromCoverage } from './sdf'
import { cssFont, sdfDepth, shapeDepth, shapeTextureKey } from './shape-texture'
import { ringSpeed, systemCount, systemUniforms } from './systems'

describe('systèmes d’anneaux', () => {
  const base = { rayon: 500, anneaux: 6, graine: 1, points: [[0.2, 0.3], [0.7, 0.6]] }

  it('une itération par centre, au moins une', () => {
    expect(systemCount(base)).toBe(2)
    expect(systemCount({ ...base, points: [] })).toBe(1)
    expect(systemCount({ ...base, points: Array.from({ length: 12 }, () => [0, 0]) })).toBe(8)
  })

  it('réglages propres à chaque centre', () => {
    const p = { ...base, systemes: [{ r: 0.5, n: 2 }] }
    const a = systemUniforms(p, 0)
    const b = systemUniforms(p, 1)
    expect(a.u_sysCentre).toEqual([0.2, 0.3])
    expect(a.u_sysRadius).toBe(250)
    expect(a.u_sysRings).toBe(8)
    expect(b.u_sysRadius).toBe(500)
    expect(b.u_sysRings).toBe(6)
    expect(a.u_sysSeed).not.toBe(b.u_sysSeed)
  })

  it('système absent ou réglages invalides', () => {
    expect(systemUniforms({ ...base, points: [] }, 0).u_sysRings).toBe(0)
    const p = { ...base, systemes: [{ r: -3, n: -50 }, 'x'] }
    expect(systemUniforms(p, 0).u_sysRadius).toBe(500)
    expect(systemUniforms(p, 0).u_sysRings).toBe(1)
    expect(systemUniforms(p, 1).u_sysRings).toBe(6)
  })

  it('vitesses propres : alternées et en dégradé (les anneaux glissent)', () => {
    expect([0, 1, 2].map((k) => ringSpeed('alterne', k, 3, 30))).toEqual([30, -30, 30])
    const d = [0, 1, 2].map((k) => ringSpeed('degrade', k, 3, 30))
    expect(d).toEqual([10, 20, 30])
  })
})

/** Couverture anticrénelée d'un disque (suréchantillonnage 8×8). */
function diskCoverage(n: number, cx: number, cy: number, r: number): Float32Array {
  const cov = new Float32Array(n * n)
  const s = 8
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      let hit = 0
      for (let j = 0; j < s; j++)
        for (let i = 0; i < s; i++) if (Math.hypot(x + (i + 0.5) / s - cx, y + (j + 0.5) / s - cy) < r) hit++
      cov[y * n + x] = hit / (s * s)
    }
  return cov
}

describe('transformée de distance', () => {
  it('donne la distance euclidienne exacte à un germe', () => {
    const w = 9
    const h = 7
    const g = new Float64Array(w * h).fill(1e20)
    g[3 * w + 4] = 0
    edt2d(g, w, h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) expect(g[y * w + x]).toBeCloseTo((x - 4) ** 2 + (y - 3) ** 2, 6)
  })

  it('prend le germe le plus proche parmi plusieurs', () => {
    const w = 16
    const g = new Float64Array(w).fill(1e20)
    g[2] = 0
    g[12] = 0
    edt2d(g, w, 1)
    expect(Array.from(g)).toEqual([4, 1, 0, 1, 4, 9, 16, 25, 16, 9, 4, 1, 0, 1, 4, 9])
  })
})

describe('SDF depuis une couverture', () => {
  it('suit |p| − r pour un disque, à moins d’un demi-pixel', () => {
    const n = 64
    const r = 20
    const sdf = sdfFromCoverage(diskCoverage(n, 32, 32, r), n, n)
    let worst = 0
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        const exact = Math.hypot(x + 0.5 - 32, y + 0.5 - 32) - r
        worst = Math.max(worst, Math.abs(sdf[y * n + x] - exact))
      }
    expect(worst).toBeLessThan(0.6)
    expect(sdf[32 * n + 32]).toBeLessThan(-18.5)
    expect(sdf[0]).toBeGreaterThan(20)
  })

  it('reste borné pour une forme vide ou pleine', () => {
    const empty = sdfFromCoverage(new Float32Array(16), 4, 4)
    const full = sdfFromCoverage(new Float32Array(16).fill(1), 4, 4)
    expect(Math.max(...empty)).toBe(8)
    expect(Math.min(...full)).toBe(-8)
  })
})

describe('géométrie des formes', () => {
  it('replie l’angle depuis le haut, symétrique', () => {
    expect(foldAngle(0, -1, 5)).toBeCloseTo(0)
    expect(foldAngle(1, -1, 4)).toBeCloseTo(Math.PI / 4)
    expect(foldAngle(1, 0, 4)).toBeCloseTo(0)
    expect(foldAngle(0.3, -1, 6)).toBeCloseTo(foldAngle(-0.3, -1, 6))
  })

  it('étoile : pointes à 1, creux à k, distance nulle sur le contour', () => {
    const n = 5
    const k = 0.4
    expect(starRadius(0, n, k)).toBeCloseTo(1)
    expect(starRadius(Math.PI / n, n, k)).toBeCloseTo(k)
    expect(sdStar(0, -1, n, k)).toBeCloseTo(0)
    const a = Math.PI / n
    expect(sdStar(k * Math.sin(a), -k * Math.cos(a), n, k)).toBeCloseTo(0)
    expect(sdStar(0, 0, n, k)).toBeLessThan(0)
    expect(sdStar(0, -2, n, k)).toBeCloseTo(1)
  })

  it('polygone = étoile au creux cos(π/n) : apothème au milieu des côtés', () => {
    const n = 6
    const k = polygonInner(n)
    expect(starRadius(Math.PI / n, n, k)).toBeCloseTo(Math.cos(Math.PI / n))
    // Le contour est droit : la projection sur la normale du côté est constante.
    for (const phi of [0, 0.1, 0.3, Math.PI / n]) {
      expect(starRadius(phi, n, k) * Math.cos(Math.PI / n - phi)).toBeCloseTo(k)
    }
    expect(sdStar(0, 0, n, k)).toBeCloseTo(-k)
  })

  it('la jauge homothétique est 1-homogène', () => {
    for (const [x, y] of [
      [0.3, -0.7],
      [-1.2, 0.4],
      [0.05, 2],
    ]) {
      expect(starGauge(3 * x, 3 * y, 7, 0.5)).toBeCloseTo(3 * starGauge(x, y, 7, 0.5))
    }
    expect(starGauge(0, -1, 7, 0.5)).toBeCloseTo(1)
  })

  it('carré de demi-côté 1', () => {
    expect(sdSquare(0, 0)).toBe(-1)
    expect(sdSquare(1, 0.3)).toBeCloseTo(0)
    expect(sdSquare(2, 2)).toBeCloseTo(Math.SQRT2)
  })

  it('prolonge le SDF hors du domaine de la texture', () => {
    const circle = (x: number, y: number) => Math.hypot(x, y) - 1
    expect(sdfOutside(5, 0, circle)).toBeCloseTo(4, 2)
    expect(sdfOutside(0.5, 0, circle)).toBeCloseTo(-0.5)
  })
})

describe('cadrage dans la texture', () => {
  it('centre la boîte, plus grande demi-dimension = 1 unité', () => {
    const { scale, tx, ty } = fitTransform([0, 0, 24, 12])
    expect(scale * 12).toBeCloseTo(SDF_PX_PER_UNIT)
    expect(12 * scale + tx).toBeCloseTo(SDF_SIZE / 2)
    expect(6 * scale + ty).toBeCloseTo(SDF_SIZE / 2)
    expect(SDF_PX_PER_UNIT * 2 * SDF_DOMAIN).toBe(SDF_SIZE)
  })
})

describe('boîte d’un chemin SVG', () => {
  it('commandes absolues et relatives, l implicites, H/V, Z', () => {
    expect(pathBBox('M10 10 L20 10 L20 30 Z')).toEqual([10, 10, 20, 30])
    expect(pathBBox('m10 10 10 0 0 20z')).toEqual([10, 10, 20, 30])
    expect(pathBBox('M0 0H5V-3h-10')).toEqual([-5, -3, 5, 0])
  })

  it('nombres compacts (.5.5, -1-2, exposants)', () => {
    expect(pathBBox('M.5.5l1-2')).toEqual([0.5, -1.5, 1.5, 0.5])
    expect(pathBBox('M1e1 0L2E1 1e0')).toEqual([10, 0, 20, 1])
  })

  it('courbe de Bézier : ventre inclus, sans les points de contrôle', () => {
    const b = pathBBox('M0 0C0 10 10 10 10 0')!
    expect(b[3]).toBeCloseTo(7.5, 1)
    expect(b[3]).toBeLessThan(10)
    const q = pathBBox('M0 0Q5 10 10 0')!
    expect(q[3]).toBeCloseTo(5, 1)
  })

  it('arc : demi-cercle', () => {
    const b = pathBBox('M0 0A5 5 0 0 1 10 0')!
    expect(b[0]).toBeCloseTo(0)
    expect(b[2]).toBeCloseTo(10)
    expect(Math.min(Math.abs(b[1]), Math.abs(b[3]))).toBeLessThan(1e-9)
    expect(Math.max(Math.abs(b[1]), Math.abs(b[3]))).toBeCloseTo(5, 1)
    // Rayon trop petit : agrandi pour passer par les deux extrémités.
    const pts = arcPoints(0, 0, 1, 1, 0, false, true, 10, 0)
    expect(pts.at(-1)![0]).toBeCloseTo(10)
    for (const [x, y] of pts) expect(Math.hypot(x - 5, y)).toBeCloseTo(5)
  })

  it('chemin vide ou illisible', () => {
    expect(pathBBox('')).toBeNull()
    expect(pathBBox('12 34')).toBeNull()
    expect(pathBBox('M1 1 Z 3')).toEqual([1, 1, 1, 1])
  })
})

describe('texture de forme', () => {
  it('clé de cache selon la forme', () => {
    expect(shapeTextureKey({ forme: 'cercle', texte: 'A' })).toBe('-')
    expect(shapeTextureKey({ forme: 'glyphe', texte: 'A', police: 'Arial' })).not.toBe(shapeTextureKey({ forme: 'glyphe', texte: 'B', police: 'Arial' }))
    expect(shapeTextureKey({ forme: 'svg', chemin: 'M0 0' })).toContain('M0 0')
  })

  it('profondeur de la forme', () => {
    expect(sdfDepth([0.3, -0.25, 1, -0.1])).toBe(0.25)
    expect(sdfDepth([4])).toBe(1e-3)
    expect(shapeDepth({ forme: 'cercle' })).toBe(1)
  })

  it('police CSS nettoyée', () => {
    expect(cssFont('Arial Black', 200)).toBe('200px "Arial Black", sans-serif')
    expect(cssFont('bold Georgia', 50)).toBe('bold 50px "Georgia", sans-serif')
    expect(cssFont('"x"; color: red', 10)).toBe('10px "x color: red", sans-serif')
    expect(cssFont('', 10)).toBe('10px "sans-serif", sans-serif')
  })
})
