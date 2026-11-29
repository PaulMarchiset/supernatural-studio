// Géométrie des formes, en « unités de forme » (1 = taille de la forme).
// Miroir JS des fonctions GLSL de shape-rotate.frag (mêmes formules) : sert
// aux tests et à la mise en place de la texture SDF. Pur.

/** Côté de la texture SDF (glyphe / SVG), en pixels. */
export const SDF_SIZE = 512
/** La texture couvre [-SDF_DOMAIN, SDF_DOMAIN]² en unités de forme. */
export const SDF_DOMAIN = 2
/** Pixels de texture par unité de forme. */
export const SDF_PX_PER_UNIT = SDF_SIZE / (2 * SDF_DOMAIN)

export type BBox = [x0: number, y0: number, x1: number, y1: number]

/**
 * Transformation (échelle puis translation) qui place `bbox` (coordonnées
 * quelconques) au centre de la texture, sa plus grande demi-dimension valant
 * une unité de forme.
 */
export function fitTransform(bbox: BBox, size = SDF_SIZE, pxPerUnit = SDF_PX_PER_UNIT): { scale: number; tx: number; ty: number } {
  const [x0, y0, x1, y1] = bbox
  const half = Math.max(x1 - x0, y1 - y0) / 2
  const scale = half > 0 ? pxPerUnit / half : 1
  return { scale, tx: size / 2 - ((x0 + x1) / 2) * scale, ty: size / 2 - ((y0 + y1) / 2) * scale }
}

/** Angle replié dans un secteur [0, π/n] ; 0 = pointe vers le haut (y vers le bas). */
export function foldAngle(x: number, y: number, n: number): number {
  const sector = (2 * Math.PI) / n
  let a = Math.atan2(x, -y)
  a = ((a % sector) + sector) % sector
  return Math.min(a, sector - a)
}

/** Creux d'un polygone régulier (apothème / rayon) : un polygone est une étoile à ce creux. */
export function polygonInner(n: number): number {
  return Math.cos(Math.PI / n)
}

/**
 * Rayon du contour d'une étoile à n branches (pointes à 1, creux à k) dans la
 * direction repliée φ ∈ [0, π/n].
 */
export function starRadius(phi: number, n: number, k: number): number {
  const h = Math.PI / n
  const ey = k * Math.sin(h)
  const ex = k * Math.cos(h) - 1
  return ey / (Math.cos(phi) * ey - Math.sin(phi) * ex)
}

/** Jauge homothétique : 1 sur le contour, proportionnelle au rayon (copies concentriques de la forme). */
export function starGauge(x: number, y: number, n: number, k: number): number {
  return Math.hypot(x, y) / starRadius(foldAngle(x, y, n), n, k)
}

/** Distance signée exacte au contour d'une étoile (rayon des pointes 1), négative dedans. */
export function sdStar(x: number, y: number, n: number, k: number): number {
  const r = Math.hypot(x, y)
  const phi = foldAngle(x, y, n)
  const qx = r * Math.cos(phi)
  const qy = r * Math.sin(phi)
  const h = Math.PI / n
  const ex = k * Math.cos(h) - 1
  const ey = k * Math.sin(h)
  const wx = qx - 1
  const wy = qy
  const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey)))
  const d = Math.hypot(wx - ex * t, wy - ey * t)
  return ex * wy - ey * wx > 0 ? -d : d
}

/** Distance signée à un carré de demi-côté 1. */
export function sdSquare(x: number, y: number): number {
  const dx = Math.abs(x) - 1
  const dy = Math.abs(y) - 1
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0)
}

/**
 * Distance hors de la texture : distance au point le plus proche du domaine
 * plus la valeur du SDF en ce point (borne supérieure, exacte loin de la forme).
 */
export function sdfOutside(x: number, y: number, sample: (cx: number, cy: number) => number, domain = SDF_DOMAIN): number {
  const e = domain * 0.999
  const cx = Math.max(-e, Math.min(e, x))
  const cy = Math.max(-e, Math.min(e, y))
  return sample(cx, cy) + Math.hypot(x - cx, y - cy)
}
