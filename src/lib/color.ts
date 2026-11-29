// Couleur : sRGB ⇄ linéaire, hex, OKLab / OKLCh. Fonctions pures.
// Toutes les couleurs du document sont stockées en hex sRGB ("#rrggbb") ;
// le moteur les convertit en linéaire pour les shaders.

export type RGB = [number, number, number]
export type OKLab = [number, number, number]
/** L (0..1), C (0..~0.37), h (degrés 0..360). */
export type OKLCh = [number, number, number]

export function srgbToLinear(v: number): number {
  return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4
}

export function linearToSrgb(v: number): number {
  return v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

export function hexToRgb(hex: string): RGB {
  let h = hex.trim().replace(/^#/, '')
  if (h.length === 3) h = h.split('').map((c) => c + c).join('')
  const n = Number.parseInt(h.slice(0, 6), 16)
  if (!Number.isFinite(n)) return [0, 0, 0]
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

export function rgbToHex([r, g, b]: RGB): string {
  const to = (v: number) => Math.round(clamp01(v) * 255).toString(16).padStart(2, '0')
  return `#${to(r)}${to(g)}${to(b)}`
}

/** Hex sRGB → RGB linéaire. */
export function hexToLinear(hex: string): RGB {
  const [r, g, b] = hexToRgb(hex)
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)]
}

export function linearToHex([r, g, b]: RGB): string {
  return rgbToHex([linearToSrgb(r), linearToSrgb(g), linearToSrgb(b)])
}

/** RGB linéaire → OKLab (Björn Ottosson). */
export function linearToOklab([r, g, b]: RGB): OKLab {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ]
}

export function oklabToLinear([L, a, b]: OKLab): RGB {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ]
}

export function oklabToOklch([L, a, b]: OKLab): OKLCh {
  const h = (Math.atan2(b, a) * 180) / Math.PI
  return [L, Math.hypot(a, b), (h + 360) % 360]
}

export function oklchToOklab([L, C, h]: OKLCh): OKLab {
  const r = (h * Math.PI) / 180
  return [L, C * Math.cos(r), C * Math.sin(r)]
}

export function inSrgbGamut(rgb: RGB, eps = 1e-4): boolean {
  return rgb.every((v) => v >= -eps && v <= 1 + eps)
}

/** OKLCh → hex, en réduisant la chroma si la couleur sort du gamut sRGB. */
export function oklchToHex(lch: OKLCh): { hex: string; clipped: boolean } {
  let [L, C] = lch
  const h = lch[2]
  let rgb = oklabToLinear(oklchToOklab([L, C, h]))
  if (inSrgbGamut(rgb)) return { hex: linearToHex(rgb), clipped: false }
  let lo = 0
  let hi = C
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (inSrgbGamut(oklabToLinear(oklchToOklab([L, mid, h])))) lo = mid
    else hi = mid
  }
  C = lo
  L = Math.min(1, Math.max(0, L))
  rgb = oklabToLinear(oklchToOklab([L, C, h]))
  return { hex: linearToHex(rgb.map(clamp01) as RGB), clipped: true }
}

export function hexToOklch(hex: string): OKLCh {
  return oklabToOklch(linearToOklab(hexToLinear(hex)))
}

/** Interpolation de deux couleurs hex en OKLab (perceptuellement régulière). */
export function mixHexOklab(a: string, b: string, t: number): string {
  const A = linearToOklab(hexToLinear(a))
  const B = linearToOklab(hexToLinear(b))
  const m: OKLab = [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t]
  return linearToHex(oklabToLinear(m).map(clamp01) as RGB)
}

/** Luminance relative en lumière linéaire (Rec. 709). */
export function luminance([r, g, b]: RGB): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
