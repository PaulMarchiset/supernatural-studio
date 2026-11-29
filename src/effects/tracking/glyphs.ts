// Étiquettes « x: 985  y: 649 » : atlas de glyphes (Inter Tight, police libre
// OFL embarquée) rastérisé une fois avec OffscreenCanvas, mipmappé pour rester
// net et anticrénelé à toute taille de texte ; plus une table des avances.
// Le shader compose lui-même les chiffres à partir des coordonnées.

import type { TextureData } from '../contract'
import fontUrl from './inter-tight-latin.woff2'

/** Glyphes de l'atlas, dans l'ordre des cellules. L'espace n'a pas d'encre. */
export const GLYPHS = '0123456789xy: '
export const GLYPH = { x: 10, y: 11, colon: 12, space: 13 } as const

/** Géométrie de l'atlas (px) : une cellule carrée par glyphe, sur une ligne. */
export const ATLAS = {
  cell: 128,
  /** Taille de la police dans l'atlas (1 em). */
  font: 80,
  /** Ligne de base, depuis le haut de la cellule. */
  baseline: 100,
  /** Marge gauche avant l'origine du glyphe. */
  pad: 16,
  cells: 16,
} as const

const FAMILY = 'cfx-tracking-inter-tight'
const WEIGHT = 500

/** Constantes GLSL partagées avec le shader (mêmes valeurs que ci-dessus). */
export function glslGlyphConstants(): string {
  const f = (v: number) => v.toFixed(1)
  return [
    `const float ATLAS_CELL = ${f(ATLAS.cell)};`,
    `const float ATLAS_FONT = ${f(ATLAS.font)};`,
    `const float ATLAS_BASE = ${f(ATLAS.baseline)};`,
    `const float ATLAS_PAD = ${f(ATLAS.pad)};`,
    `const float ATLAS_W = ${f(ATLAS.cell * ATLAS.cells)};`,
    `const int G_X = ${GLYPH.x};`,
    `const int G_Y = ${GLYPH.y};`,
    `const int G_COLON = ${GLYPH.colon};`,
    `const int G_SPACE = ${GLYPH.space};`,
    '',
  ].join('\n')
}

/** Largeurs mesurées (px atlas) → avances en em, une par cellule de l'atlas. */
export function advancesFromWidths(widths: number[], fontPx: number = ATLAS.font): Float32Array {
  const out = new Float32Array(ATLAS.cells)
  widths.slice(0, ATLAS.cells).forEach((w, i) => (out[i] = Math.max(0, w) / fontPx))
  return out
}

export interface GlyphAssets {
  atlas: TextureData
  metrics: TextureData
}

const empty = (): GlyphAssets => ({
  atlas: { width: 1, height: 1, format: 'r8', data: new Uint8Array(1) },
  metrics: { width: ATLAS.cells, height: 1, format: 'r32f', data: new Float32Array(ATLAS.cells), filter: 'nearest' },
})

async function loadFamily(): Promise<string> {
  const fallback = 'Arial, Helvetica, sans-serif'
  if (typeof FontFace === 'undefined') return fallback
  try {
    const face = new FontFace(FAMILY, `url(${fontUrl})`, { weight: '100 900' })
    await face.load()
    const set = (globalThis as { fonts?: FontFaceSet }).fonts ?? (typeof document !== 'undefined' ? document.fonts : undefined)
    set?.add(face)
    return `"${FAMILY}", ${fallback}`
  } catch {
    return fallback
  }
}

async function rasterize(): Promise<GlyphAssets> {
  if (typeof OffscreenCanvas === 'undefined') return empty()
  const family = await loadFamily()
  const w = ATLAS.cell * ATLAS.cells
  const canvas = new OffscreenCanvas(w, ATLAS.cell)
  const g = canvas.getContext('2d', { willReadFrequently: true })
  if (!g) return empty()
  g.font = `${WEIGHT} ${ATLAS.font}px ${family}`
  g.textAlign = 'left'
  g.textBaseline = 'alphabetic'
  g.fillStyle = '#fff'
  const widths: number[] = []
  for (let i = 0; i < GLYPHS.length; i++) {
    const ch = GLYPHS[i]
    widths.push(g.measureText(ch).width)
    if (ch !== ' ') g.fillText(ch, i * ATLAS.cell + ATLAS.pad, ATLAS.baseline)
  }
  const rgba = g.getImageData(0, 0, w, ATLAS.cell).data
  const cov = new Uint8Array(w * ATLAS.cell)
  for (let i = 0; i < cov.length; i++) cov[i] = rgba[i * 4 + 3]
  return {
    atlas: { width: w, height: ATLAS.cell, format: 'r8', data: cov, filter: 'linear', wrap: 'clamp', mipmaps: true },
    metrics: { width: ATLAS.cells, height: 1, format: 'r32f', data: advancesFromWidths(widths), filter: 'nearest' },
  }
}

let pending: Promise<GlyphAssets> | null = null

/** Atlas et avances, calculés une seule fois (partagés par les deux textures). */
export function glyphAssets(): Promise<GlyphAssets> {
  pending ??= rasterize().catch(() => empty())
  return pending
}
