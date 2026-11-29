// LUT 3D au format .cube (Adobe / Resolve) → asset raster du projet.
//
// Rangement de l'asset (lu par l'effet Couleur) : texture 2D de N² × N
// texels RGBA f16, une tranche N × N par valeur de bleu posée côte à côte :
// texel (x = r + b·N, y = g). Les entrées du fichier (rouge le plus rapide,
// puis vert, puis bleu) sont des couleurs encodées (Rec.709 / sRGB) dans 0..1.

import { floatToHalf } from '../lib/frame'
import { base64FromBytes, uid } from '../lib/util'
import type { RasterAsset } from './types'

/** Taille maximale acceptée (65 = les plus grosses LUT courantes). */
export const MAX_LUT_SIZE = 65

export interface CubeLut {
  title: string
  size: number
  /** size³ × 3 valeurs, rouge le plus rapide. */
  data: Float32Array
}

/** Lit un fichier .cube. Lève une erreur en français si le fichier ne convient pas. */
export function parseCube(text: string): CubeLut {
  let title = ''
  let size = 0
  const values: number[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const [key, ...rest] = line.split(/\s+/)
    const upper = key.toUpperCase()
    if (upper === 'TITLE') title = line.slice(5).trim().replace(/^"|"$/g, '')
    else if (upper === 'LUT_1D_SIZE') throw new Error('LUT 1D non prise en charge (seules les LUT 3D le sont).')
    else if (upper === 'LUT_3D_SIZE') size = Number(rest[0])
    else if (upper === 'DOMAIN_MIN' || upper === 'DOMAIN_MAX') {
      const want = upper === 'DOMAIN_MIN' ? 0 : 1
      if (rest.some((v) => Math.abs(Number(v) - want) > 1e-6)) throw new Error('Domaine de LUT non pris en charge (0..1 seulement).')
    } else if (/^[-+.\d]/.test(key)) {
      const rgb = [key, ...rest].slice(0, 3).map(Number)
      if (rgb.length < 3 || rgb.some((v) => !Number.isFinite(v))) throw new Error(`Ligne illisible : « ${line} »`)
      values.push(...rgb)
    }
    // Autres mots-clés (LUT_IN_VIDEO_RANGE…) : ignorés.
  }
  if (!Number.isInteger(size) || size < 2 || size > MAX_LUT_SIZE) throw new Error(`Taille de LUT invalide (${size || 'absente'}).`)
  const expected = size ** 3 * 3
  if (values.length !== expected) throw new Error(`LUT incomplète : ${values.length / 3} entrées pour ${size ** 3} attendues.`)
  return { title, size, data: Float32Array.from(values) }
}

/** Range une LUT dans un asset raster (voir l'en-tête du fichier). */
export function lutToAsset(lut: CubeLut, name: string): RasterAsset {
  const n = lut.size
  const w = n * n
  const out = new Uint16Array(w * n * 4)
  for (let b = 0; b < n; b++)
    for (let g = 0; g < n; g++)
      for (let r = 0; r < n; r++) {
        const src = (r + n * g + n * n * b) * 3
        const dst = (g * w + b * n + r) * 4
        out[dst] = floatToHalf(lut.data[src])
        out[dst + 1] = floatToHalf(lut.data[src + 1])
        out[dst + 2] = floatToHalf(lut.data[src + 2])
        out[dst + 3] = floatToHalf(1)
      }
  return {
    id: uid('lut'),
    kind: 'raster',
    name,
    width: w,
    height: n,
    channels: 4,
    format: 'f16',
    data: base64FromBytes(new Uint8Array(out.buffer)),
  }
}
