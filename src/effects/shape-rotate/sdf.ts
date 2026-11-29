// Champs de distance signée (SDF) à partir d'une couverture 0..1 (glyphe ou
// SVG rastérisé). Transformée de distance euclidienne exacte de Felzenszwalb
// & Huttenlocher, initialisée avec la couverture anticrénelée pour une
// frontière sous-pixel. Pur : testé sans navigateur.

const INF = 1e20

/** Transformée 1D en place sur des distances au carré (f[offset + i*stride]). */
function edt1d(f: Float64Array, offset: number, stride: number, n: number, d: Float64Array, v: Int32Array, z: Float64Array): void {
  v[0] = 0
  z[0] = -INF
  z[1] = INF
  let k = 0
  for (let q = 1; q < n; q++) {
    const fq = f[offset + q * stride] + q * q
    let r = v[k]
    let s = (fq - (f[offset + r * stride] + r * r)) / (2 * q - 2 * r)
    // z[0] = -INF : la boucle s'arrête toujours à k = 0.
    while (s <= z[k]) {
      k--
      r = v[k]
      s = (fq - (f[offset + r * stride] + r * r)) / (2 * q - 2 * r)
    }
    k++
    v[k] = q
    z[k] = s
    z[k + 1] = INF
  }
  k = 0
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++
    const r = v[k]
    d[q] = (q - r) * (q - r) + f[offset + r * stride]
  }
  for (let q = 0; q < n; q++) f[offset + q * stride] = d[q]
}

/** Transformée 2D en place : grid contient 0 sur les germes, INF ailleurs (ou un carré de distance initial). */
export function edt2d(grid: Float64Array, width: number, height: number): void {
  const n = Math.max(width, height)
  const d = new Float64Array(n)
  const v = new Int32Array(n)
  const z = new Float64Array(n + 1)
  for (let x = 0; x < width; x++) edt1d(grid, x, width, height, d, v, z)
  for (let y = 0; y < height; y++) edt1d(grid, y * width, 1, width, d, v, z)
}

/**
 * Distance signée (pixels, négative à l'intérieur) au contour d'une
 * couverture `cov` (0 = dehors, 1 = dedans). Les valeurs sont bornées à
 * ±(width + height) quand la forme est vide ou pleine.
 */
export function sdfFromCoverage(cov: ArrayLike<number>, width: number, height: number): Float32Array {
  const size = width * height
  const outer = new Float64Array(size) // distance à l'intérieur → positive dehors
  const inner = new Float64Array(size) // distance à l'extérieur → positive dedans
  for (let i = 0; i < size; i++) {
    const a = cov[i]
    if (a >= 1) {
      outer[i] = 0
      inner[i] = INF
    } else if (a <= 0) {
      outer[i] = INF
      inner[i] = 0
    } else {
      const e = 0.5 - a
      outer[i] = e > 0 ? e * e : 0
      inner[i] = e < 0 ? e * e : 0
    }
  }
  edt2d(outer, width, height)
  edt2d(inner, width, height)
  const max = width + height
  const out = new Float32Array(size)
  for (let i = 0; i < size; i++) {
    const s = Math.sqrt(outer[i]) - Math.sqrt(inner[i])
    out[i] = Math.max(-max, Math.min(max, s))
  }
  return out
}
