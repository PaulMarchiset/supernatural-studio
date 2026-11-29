// Masques raster, en TypeScript pur (pas de DOM) : remplissage antialiasé de
// formes, contour progressif (flou), encodage des assets u8, contours
// (marching squares) pour les « fourmis ». Partagé par select-rect,
// select-lasso et mask-brush (et un futur select-sam).

import type { Vec2 } from '../../document/params'
import type { MaskShape, RasterAsset } from '../../document/types'
import { base64FromBytes, bytesFromBase64 } from '../../lib/util'

/** Côté long maximal d'un masque peint (le moteur l'échantillonne en linéaire). */
export const MASK_MAX = 2048

export interface MaskBuffer {
  width: number
  height: number
  /** 1 octet par pixel, ligne 0 = haut de l'image (v = 0). */
  data: Uint8Array
}

export type SelectMode = 'replace' | 'add' | 'subtract'

/** Taille du masque raster pour une image (proportions gardées, ≤ MASK_MAX). */
export function maskSizeFor(imageW: number, imageH: number): [number, number] {
  if (!(imageW > 0) || !(imageH > 0)) return [0, 0]
  const k = Math.min(1, MASK_MAX / Math.max(imageW, imageH))
  return [Math.max(1, Math.round(imageW * k)), Math.max(1, Math.round(imageH * k))]
}

export function filledMask(width: number, height: number, value: number): MaskBuffer {
  return { width, height, data: new Uint8Array(width * height).fill(value) }
}

// --- formes → polygones -----------------------------------------------------------

/** Polygone (coordonnées à plat x0,y0,x1,y1…) d'une forme uv, à l'échelle w × h. */
export function shapeToPolygon(s: MaskShape, w: number, h: number, segments?: number): number[] {
  if (s.type === 'rect') {
    const x0 = s.x * w
    const y0 = s.y * h
    const x1 = (s.x + s.w) * w
    const y1 = (s.y + s.h) * h
    return [x0, y0, x1, y0, x1, y1, x0, y1]
  }
  if (s.type === 'ellipse') {
    const rx = s.rx * w
    const ry = s.ry * h
    const n = segments ?? Math.min(720, Math.max(24, Math.ceil((Math.PI * 2 * Math.max(rx, ry)) / 2)))
    const out: number[] = []
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2
      out.push(s.cx * w + Math.cos(a) * rx, s.cy * h + Math.sin(a) * ry)
    }
    return out
  }
  return s.points.flatMap(([x, y]) => [x * w, y * h])
}

// --- remplissage antialiasé ---------------------------------------------------------

const SUB = 4

/** Ajoute à `row` la couverture du segment horizontal [a, b) avec un poids. */
function addSpan(row: Float32Array, a: number, b: number, weight: number): void {
  const w = row.length
  a = Math.max(0, Math.min(w, a))
  b = Math.max(0, Math.min(w, b))
  if (b <= a) return
  const ia = Math.floor(a)
  const ib = Math.floor(b)
  if (ia === ib) {
    row[ia] += (b - a) * weight
    return
  }
  row[ia] += (ia + 1 - a) * weight
  for (let i = ia + 1; i < ib; i++) row[i] += weight
  if (ib < w) row[ib] += (b - ib) * weight
}

/**
 * Couverture (0..1) de l'union de polygones, règle non nulle (comme Canvas2D),
 * 4 sous-lignes par pixel et couverture horizontale exacte.
 */
export function polygonCoverage(polys: number[][], w: number, h: number): Float32Array {
  const out = new Float32Array(w * h)
  const row = new Float32Array(w)
  const cross: { x: number; d: number }[] = []
  for (const pts of polys) {
    const n = pts.length >> 1
    if (n < 3) continue
    let ymin = Infinity
    let ymax = -Infinity
    for (let i = 1; i < pts.length; i += 2) {
      ymin = Math.min(ymin, pts[i])
      ymax = Math.max(ymax, pts[i])
    }
    const y0 = Math.max(0, Math.floor(ymin))
    const y1 = Math.min(h, Math.ceil(ymax))
    for (let y = y0; y < y1; y++) {
      row.fill(0)
      for (let s = 0; s < SUB; s++) {
        const sy = y + (s + 0.5) / SUB
        cross.length = 0
        for (let i = 0; i < n; i++) {
          const j = i + 1 === n ? 0 : i + 1
          const ax = pts[2 * i]
          const ay = pts[2 * i + 1]
          const bx = pts[2 * j]
          const by = pts[2 * j + 1]
          if ((ay <= sy && by > sy) || (by <= sy && ay > sy))
            cross.push({ x: ax + ((sy - ay) * (bx - ax)) / (by - ay), d: by > ay ? 1 : -1 })
        }
        if (cross.length < 2) continue
        cross.sort((p, q) => p.x - q.x)
        let wind = 0
        let start = 0
        for (const c of cross) {
          const prev = wind
          wind += c.d
          if (prev === 0 && wind !== 0) start = c.x
          else if (prev !== 0 && wind === 0) addSpan(row, start, c.x, 1 / SUB)
        }
      }
      const base = y * w
      for (let x = 0; x < w; x++) if (row[x] > out[base + x]) out[base + x] = Math.min(1, row[x])
    }
  }
  return out
}

export function toU8(cov: Float32Array): Uint8Array {
  const out = new Uint8Array(cov.length)
  for (let i = 0; i < cov.length; i++) out[i] = Math.round(Math.max(0, Math.min(1, cov[i])) * 255)
  return out
}

/** Rayon de boîte dont 3 passages approchent un flou gaussien d'écart-type sigma. */
export function boxRadiusFor(sigma: number): number {
  return sigma > 0 ? Math.max(0, Math.round((Math.sqrt(1 + 4 * sigma * sigma) - 1) / 2)) : 0
}

function boxLine(src: Float32Array, dst: Float32Array, n: number, stride: number, offset: number, r: number): void {
  const inv = 1 / (2 * r + 1)
  const at = (i: number) => src[offset + Math.max(0, Math.min(n - 1, i)) * stride]
  let acc = 0
  for (let k = -r; k <= r; k++) acc += at(k)
  for (let i = 0; i < n; i++) {
    dst[offset + i * stride] = acc * inv
    acc += at(i + r + 1) - at(i - r)
  }
}

/** Flou ≈ gaussien (3 boîtes séparables, bords répliqués). */
export function blurU8(buf: MaskBuffer, sigma: number): MaskBuffer {
  const r = boxRadiusFor(sigma)
  if (r === 0) return buf
  const { width: w, height: h } = buf
  const a = Float32Array.from(buf.data)
  const b = new Float32Array(a.length)
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < h; y++) boxLine(a, b, w, 1, y * w, r)
    for (let x = 0; x < w; x++) boxLine(b, a, h, w, x, r)
  }
  const data = new Uint8Array(a.length)
  for (let i = 0; i < a.length; i++) data[i] = Math.round(Math.max(0, Math.min(255, a[i])))
  return { width: w, height: h, data }
}

/** Rastérise des formes uv dans un masque w × h, contour progressif en pixels du masque. */
export function rasterizeShapes(shapes: MaskShape[], w: number, h: number, featherPx: number): MaskBuffer {
  const cov = polygonCoverage(
    shapes.map((s) => shapeToPolygon(s, w, h)),
    w,
    h,
  )
  return blurU8({ width: w, height: h, data: toU8(cov) }, featherPx)
}

/** Combine une forme rastérisée avec le masque existant. */
export function combineMasks(base: MaskBuffer, shape: MaskBuffer, mode: SelectMode): MaskBuffer {
  if (mode === 'replace') return shape
  const data = new Uint8Array(base.data.length)
  for (let i = 0; i < data.length; i++)
    data[i] = mode === 'add' ? Math.max(base.data[i], shape.data[i]) : Math.min(base.data[i], 255 - shape.data[i])
  return { width: base.width, height: base.height, data }
}

// --- assets --------------------------------------------------------------------------

export function encodeMask(id: string, buf: MaskBuffer): RasterAsset {
  return { id, kind: 'raster', width: buf.width, height: buf.height, channels: 1, format: 'u8', data: base64FromBytes(buf.data) }
}

const decoded = new WeakMap<RasterAsset, MaskBuffer>()

/** Masque d'un asset u8 (1er canal), mis en cache par identité (les assets sont immuables). */
export function decodeMask(a: RasterAsset): MaskBuffer | null {
  const hit = decoded.get(a)
  if (hit) return hit
  if (a.format !== 'u8') return null
  const bytes = bytesFromBase64(a.data)
  const n = a.width * a.height
  if (bytes.length < n * a.channels) return null
  let data = bytes
  if (a.channels !== 1) {
    data = new Uint8Array(n)
    for (let i = 0; i < n; i++) data[i] = bytes[i * a.channels]
  }
  const buf = { width: a.width, height: a.height, data }
  decoded.set(a, buf)
  return buf
}

/** Enregistre le tampon déjà connu d'un asset qu'on vient d'encoder (évite de le redécoder). */
export function primeDecoded(a: RasterAsset, buf: MaskBuffer): void {
  decoded.set(a, buf)
}

// --- contours --------------------------------------------------------------------------

/** Réduit au plus proche à `maxSide` de côté long. */
export function downsample(buf: MaskBuffer, maxSide: number): MaskBuffer {
  const k = Math.max(buf.width, buf.height) / maxSide
  if (k <= 1) return buf
  const w = Math.max(1, Math.round(buf.width / k))
  const h = Math.max(1, Math.round(buf.height / k))
  const data = new Uint8Array(w * h)
  for (let y = 0; y < h; y++) {
    const sy = Math.min(buf.height - 1, Math.floor(((y + 0.5) * buf.height) / h))
    for (let x = 0; x < w; x++) data[y * w + x] = buf.data[sy * buf.width + Math.min(buf.width - 1, Math.floor(((x + 0.5) * buf.width) / w))]
  }
  return { width: w, height: h, data }
}

// Segments par cas (coins tl=8, tr=4, br=2, bl=1) ; arêtes 0 haut, 1 droite, 2 bas, 3 gauche.
const CASES: number[][] = [
  [],
  [3, 2],
  [2, 1],
  [3, 1],
  [0, 1],
  [0, 1, 3, 2],
  [0, 2],
  [0, 3],
  [0, 3],
  [0, 2],
  [0, 3, 2, 1],
  [0, 1],
  [3, 1],
  [2, 1],
  [3, 2],
  [],
]

/**
 * Contours fermés du masque au seuil donné (marching squares, bords fermés
 * par un cadre vide), en coordonnées uv. Le masque est d'abord réduit à
 * `maxSide` pour que la surcouche reste légère.
 */
export function maskContours(src: MaskBuffer, maxSide = 512, threshold = 128): Vec2[][] {
  const buf = downsample(src, maxSide)
  const W = buf.width
  const H = buf.height
  const GW = W + 2
  const GH = H + 2
  const val = (gx: number, gy: number) => (gx < 1 || gy < 1 || gx > W || gy > H ? 0 : buf.data[(gy - 1) * W + gx - 1])
  // Arête horizontale (gx,gy)→(gx+1,gy) : id pair ; verticale (gx,gy)→(gx,gy+1) : id impair.
  const edgeId = (cx: number, cy: number, e: number) =>
    e === 0 ? (cy * GW + cx) * 2 : e === 2 ? ((cy + 1) * GW + cx) * 2 : e === 3 ? (cy * GW + cx) * 2 + 1 : (cy * GW + cx + 1) * 2 + 1
  const links = new Map<number, number[]>()
  const link = (a: number, b: number) => {
    const la = links.get(a)
    if (la) la.push(b)
    else links.set(a, [b])
    const lb = links.get(b)
    if (lb) lb.push(a)
    else links.set(b, [a])
  }
  for (let cy = 0; cy < GH - 1; cy++)
    for (let cx = 0; cx < GW - 1; cx++) {
      const c =
        (val(cx, cy) >= threshold ? 8 : 0) |
        (val(cx + 1, cy) >= threshold ? 4 : 0) |
        (val(cx + 1, cy + 1) >= threshold ? 2 : 0) |
        (val(cx, cy + 1) >= threshold ? 1 : 0)
      const segs = CASES[c]
      for (let i = 0; i < segs.length; i += 2) link(edgeId(cx, cy, segs[i]), edgeId(cx, cy, segs[i + 1]))
    }
  const point = (id: number): Vec2 => {
    const cell = id >> 1
    const gx = cell % GW
    const gy = Math.floor(cell / GW)
    const a = val(gx, gy)
    const horizontal = (id & 1) === 0
    const b = horizontal ? val(gx + 1, gy) : val(gx, gy + 1)
    const t = a === b ? 0.5 : Math.max(0, Math.min(1, (threshold - a) / (b - a)))
    const x = horizontal ? gx + t : gx
    const y = horizontal ? gy : gy + t
    return [(x - 0.5) / W, (y - 0.5) / H]
  }
  const seen = new Set<number>()
  const loops: Vec2[][] = []
  for (const start of links.keys()) {
    if (seen.has(start)) continue
    const loop: Vec2[] = []
    let prev = -1
    let cur = start
    while (!seen.has(cur)) {
      seen.add(cur)
      loop.push(point(cur))
      const next = (links.get(cur) ?? []).find((n) => n !== prev && !seen.has(n))
      if (next === undefined) break
      prev = cur
      cur = next
    }
    if (loop.length >= 3) loops.push(simplifyPath(loop, 0.35 / Math.max(W, H)))
  }
  return loops
}

// --- chemins ---------------------------------------------------------------------------

/** Ramer-Douglas-Peucker (itératif) : garde les sommets à plus de `tol` de la corde. */
export function simplifyPath(pts: Vec2[], tol: number): Vec2[] {
  if (pts.length <= 2 || tol <= 0) return pts.slice()
  const keep = new Uint8Array(pts.length)
  keep[0] = 1
  keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    const [ax, ay] = pts[a]
    const [bx, by] = pts[b]
    const dx = bx - ax
    const dy = by - ay
    const len = Math.hypot(dx, dy)
    let best = -1
    let bestD = tol
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i]
      const d = len > 0 ? Math.abs(dy * (px - ax) - dx * (py - ay)) / len : Math.hypot(px - ax, py - ay)
      if (d > bestD) {
        bestD = d
        best = i
      }
    }
    if (best >= 0) {
      keep[best] = 1
      stack.push([a, best], [best, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

/** Aire signée (formule du lacet). */
export function polygonArea(pts: Vec2[]): number {
  let s = 0
  for (let i = 0; i < pts.length; i++) {
    const [x0, y0] = pts[i]
    const [x1, y1] = pts[(i + 1) % pts.length]
    s += x0 * y1 - x1 * y0
  }
  return s / 2
}
