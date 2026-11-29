// Texture SDF des formes « glyphe » et « SVG » : rastérisation avec
// OffscreenCanvas (couverture anticrénelée), puis distance signée en unités
// de forme (négative dedans), stockée en r16f filtrable.

import type { ResolvedParams, TextureData } from '../contract'
import { fitTransform, SDF_PX_PER_UNIT, SDF_SIZE, type BBox } from './geometry'
import { pathBBox } from './path-bbox'
import { sdfFromCoverage } from './sdf'

const REF_FONT_PX = 200

/** Clé de cache : ne change que si la forme rastérisée change. */
export function shapeTextureKey(p: ResolvedParams): string {
  if (p.forme === 'glyphe') return `g\u0000${String(p.texte)}\u0000${String(p.police)}`
  if (p.forme === 'svg') return `s\u0000${String(p.chemin)}`
  return '-'
}

/** Police CSS sûre à partir d'un nom saisi (« Arial Black », « bold Georgia »...). */
export function cssFont(name: string, px: number): string {
  const clean = name.replace(/["';{}]/g, '').trim()
  const m = clean.match(/^(bold|italic|bold italic|italic bold|\d{3})\s+(.+)$/i)
  const style = m ? `${m[1]} ` : ''
  const family = (m ? m[2] : clean) || 'sans-serif'
  return `${style}${px}px "${family}", sans-serif`
}

function emptyTexture(): TextureData {
  // Forme vide : très loin de tout.
  return { width: 1, height: 1, format: 'r16f', data: new Float32Array([4]), filter: 'linear', wrap: 'clamp' }
}

/** Profondeur de la forme (unités) : opposé du minimum du SDF, au moins un petit epsilon. */
export function sdfDepth(data: ArrayLike<number>): number {
  let min = 0
  for (let i = 0; i < data.length; i++) if (data[i] < min) min = data[i]
  return Math.max(-min, 1e-3)
}

// Dernière texture construite : partagée entre la texture et l'uniform de profondeur.
let memo: { key: string; tex: TextureData; depth: number } | null = null

function shapeEntry(p: ResolvedParams): { tex: TextureData; depth: number } {
  const key = shapeTextureKey(p)
  if (memo?.key !== key) {
    const tex = rasterize(p)
    memo = { key, tex, depth: sdfDepth(tex.data as Float32Array) }
  }
  return memo
}

export function buildShapeTexture(p: ResolvedParams): TextureData {
  return shapeEntry(p).tex
}

/** Profondeur de la forme glyphe / SVG courante (1 pour les autres formes). */
export function shapeDepth(p: ResolvedParams): number {
  return p.forme === 'glyphe' || p.forme === 'svg' ? shapeEntry(p).depth : 1
}

function rasterize(p: ResolvedParams): TextureData {
  const kind = p.forme
  if ((kind !== 'glyphe' && kind !== 'svg') || typeof OffscreenCanvas === 'undefined') return emptyTexture()
  const N = SDF_SIZE
  const canvas = new OffscreenCanvas(N, N)
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) return emptyTexture()
  g.fillStyle = '#fff'

  let bbox: BBox | null = null
  let draw: (() => void) | null = null
  if (kind === 'glyphe') {
    const text = String(p.texte ?? '')
    if (!text.trim()) return emptyTexture()
    g.font = cssFont(String(p.police ?? ''), REF_FONT_PX)
    g.textAlign = 'left'
    g.textBaseline = 'alphabetic'
    const m = g.measureText(text)
    bbox = [-m.actualBoundingBoxLeft, -m.actualBoundingBoxAscent, m.actualBoundingBoxRight, m.actualBoundingBoxDescent]
    draw = () => g.fillText(text, 0, 0)
  } else {
    const d = String(p.chemin ?? '')
    bbox = pathBBox(d)
    if (bbox) {
      const path = new Path2D(d)
      draw = () => g.fill(path)
    }
  }
  if (!bbox || !draw || !(bbox[2] > bbox[0] || bbox[3] > bbox[1])) return emptyTexture()

  const { scale, tx, ty } = fitTransform(bbox)
  g.setTransform(scale, 0, 0, scale, tx, ty)
  draw()
  const rgba = g.getImageData(0, 0, N, N).data
  const cov = new Float32Array(N * N)
  for (let i = 0; i < cov.length; i++) cov[i] = rgba[i * 4 + 3] / 255
  const sdf = sdfFromCoverage(cov, N, N)
  for (let i = 0; i < sdf.length; i++) sdf[i] /= SDF_PX_PER_UNIT
  return { width: N, height: N, format: 'r16f', data: sdf, filter: 'linear', wrap: 'clamp' }
}
