// Verre cannelé : géométrie des bandes, profil du dégradé et déplacement.
// Miroir JS exact de ribbed-glass.frag (testé dans glass.test.ts) ; les
// uniforms calculés ici sont aussi ceux que reçoit le shader, pour que JS et
// GLSL ne puissent pas diverger sur l'orientation, la largeur ou le flou.
//
// Repère : pixels de rendu, y vers le bas, origine au centre de l'image.
// t = direction des bandes (angle 0 → horizontale), n = normale (vers le bas).
// Coordonnée de bande s = dot(P - C, n) / largeur + décalage ; bande k = floor(s),
// position dans la bande f = fract(s) ∈ [0, 1).

/** Ordre = index de l'enum `profile` = constantes PROFILE_* du shader. */
export const PROFILES = [
  { value: 'sawtooth', label: 'Dent de scie' },
  { value: 'triangle', label: 'Triangle' },
  { value: 'sine', label: 'Sinus' },
  { value: 'lens', label: 'Lentille' },
] as const

/** Ordre = index de l'enum `direction`. */
export const DIRECTIONS = [
  { value: 'along', label: 'Le long' },
  { value: 'across', label: 'En travers' },
] as const

/** Courbure de la lentille : pente au centre = sqrt(1 - K), au bord = 1 (normalisé). */
export const LENS_K = 0.9

/** Nombre maximal d'échantillons par passe de flou (2 passes → MAX² effectifs). */
export const BLUR_MAX_TAPS = 16

const TAU = Math.PI * 2

/**
 * Profil du dégradé dans une bande, comme une carte de déplacement :
 * f ∈ [0, 1] (bornée) → déplacement normalisé ∈ [-1, 1] (0 = gris moyen).
 */
export function profile(kind: number, f: number): number {
  const u = Math.min(Math.max(f, 0), 1)
  const x = 2 * u - 1
  switch (kind) {
    case 1: // triangle : noir → blanc → noir
      return 1 - 2 * Math.abs(x)
    case 2: // sinus : dégradé doux, continu d'une bande à l'autre
      return -Math.cos(TAU * u)
    case 3: // lentille : pente d'un profil arrondi, plus forte au bord
      return (x * Math.sqrt(1 - LENS_K)) / Math.sqrt(1 - LENS_K * x * x)
    default: // dent de scie : noir → blanc (l'affiche)
      return x
  }
}

/** Paramètres de la géométrie en pixels de rendu (déjà multipliés par pxScale). */
export interface Geometry {
  /** Centre de l'image (px de rendu). */
  center: [number, number]
  /** Direction des bandes, unitaire. */
  t: [number, number]
  /** Normale des bandes, unitaire. */
  n: [number, number]
  /** Largeur d'une bande (px de rendu, ≥ 1). */
  bandPx: number
  /** Décalage de phase total, en bandes (décalage + temps × vitesse). */
  shift: number
  /** Force du déplacement (px de rendu, signée). */
  amountPx: number
  /** Direction du déplacement : 0 = le long des bandes, 1 = en travers. */
  direction: number
  alternate: boolean
  profile: number
}

export interface GeometryInput {
  width: number // px image
  angle: number // degrés
  phase: number // bandes
  speed: number // bandes / s
  amount: number // px image
  direction: number
  alternate: boolean
  profile: number
}

export function geometry(p: GeometryInput, renderW: number, renderH: number, pxScale: number, time: number): Geometry {
  const a = (p.angle * Math.PI) / 180
  const t: [number, number] = [Math.cos(a), Math.sin(a)]
  return {
    center: [renderW / 2, renderH / 2],
    t,
    n: [-t[1], t[0]],
    bandPx: Math.max(p.width * pxScale, 1),
    shift: p.phase + time * p.speed,
    amountPx: p.amount * pxScale,
    direction: p.direction,
    alternate: p.alternate,
    profile: p.profile,
  }
}

/** Coordonnée continue de bande au point P (px de rendu). */
export function bandCoord(g: Geometry, x: number, y: number): number {
  return ((x - g.center[0]) * g.n[0] + (y - g.center[1]) * g.n[1]) / g.bandPx + g.shift
}

/** Bande et position dans la bande. */
export function band(s: number): { k: number; f: number } {
  const k = Math.floor(s)
  return { k, f: s - k }
}

/** Signe de la bande k : -1 une bande sur deux si « alterner ». */
export function bandSign(g: Geometry, k: number): number {
  return g.alternate && ((k % 2) + 2) % 2 === 1 ? -1 : 1
}

/** Déplacement normalisé (profil × signe) d'un point de la bande k en position f. */
export function bandValue(g: Geometry, k: number, f: number): number {
  return profile(g.profile, f) * bandSign(g, k)
}

/** Vecteur de déplacement (px de rendu) d'une valeur normalisée d. */
export function offset(g: Geometry, d: number): [number, number] {
  const dir = g.direction === 1 ? g.n : g.t
  return [dir[0] * d * g.amountPx, dir[1] * d * g.amountPx]
}

/** Déplacement au point P, sans anticrénelage (bande du pixel seule). */
export function displacementAt(g: Geometry, x: number, y: number): [number, number] {
  const { k, f } = band(bandCoord(g, x, y))
  return offset(g, bandValue(g, k, f))
}

/** Emprise d'un pixel le long de la normale, en bandes (projection du carré du pixel). */
export function pixelFootprint(g: Geometry): number {
  return (Math.abs(g.n[0]) + Math.abs(g.n[1])) / g.bandPx
}

/**
 * Anticrénelage à la frontière : part du pixel dans sa propre bande (0,5..1)
 * et bande voisine la plus proche (k - 1 ou k + 1) avec la position, bornée,
 * où on l'évalue.
 */
export function edgeBlend(g: Geometry, k: number, f: number): { own: number; k2: number; f2: number } {
  const pw = Math.max(pixelFootprint(g), 1e-6)
  const low = f < 0.5
  const e = low ? f : 1 - f
  return { own: Math.min(Math.max(0.5 + e / pw, 0), 1), k2: low ? k - 1 : k + 1, f2: low ? 1 : 0 }
}

/**
 * Reflet au bord (0..1) : liseré au début de la bande pour la dent de scie
 * (l'arête vive), aux deux bords pour les profils symétriques.
 */
export function highlightAt(g: Geometry, f: number, widthPx: number): number {
  const u = Math.min(Math.max(f, 0), 1)
  const e = (g.profile === 0 ? u : Math.min(u, 1 - u)) * g.bandPx
  const w = Math.max(widthPx, 0.5)
  const x = Math.min(e / w, 1)
  return 1 - x * x * (3 - 2 * x) // 1 - smoothstep(0, w, e)
}

/** Ombre (facteur multiplicatif) : vers la fin de la bande (dent de scie), vers les bords sinon. */
export function shadeAt(g: Geometry, f: number, shadow: number): number {
  const u = Math.min(Math.max(f, 0), 1)
  const x = g.profile === 0 ? u : 2 * u - 1
  return 1 - shadow * x * x
}

/**
 * Flou directionnel en deux passes de N échantillons : la passe 0 couvre la
 * longueur L avec un pas L/N, la passe 1 un pas L/N² ; leur convolution est
 * une boîte de N² échantillons au pas L/N² (flou de mouvement sans fantômes).
 */
export function blurTaps(lengthPx: number): { taps: number; steps: [number, number] } {
  const L = Math.max(lengthPx, 0)
  const taps = Math.min(Math.max(Math.ceil(Math.sqrt(L)), 1), BLUR_MAX_TAPS)
  return { taps, steps: [L / taps, L / (taps * taps)] }
}

/** Positions (relatives, px) des échantillons d'une passe de flou, centrées sur 0. */
export function blurOffsets(taps: number, step: number): number[] {
  return Array.from({ length: taps }, (_, i) => (i - (taps - 1) / 2) * step)
}
