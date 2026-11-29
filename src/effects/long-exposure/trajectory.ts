// Pose longue : trajectoire de l'appareil et profil d'exposition, en JS pur.
//
// La trajectoire p(s), s ∈ [0,1] = temps d'exposition, est une transformation
// par instant : décalage (en fraction de la diagonale de l'image), rotation et
// zoom autour du centre. Le temps est échantillonné uniformément, mais la main
// accélère puis ralentit (« élan ») : les instants lents s'accumulent en images
// fantômes nettes, reliées par des traînées douces.
//
// La trajectoire est échantillonnée en 2n+1 nœuds (demi-pas) ; le shader
// accumule n segments paraboliques début-milieu-fin (à une position tirée par pixel quand « Lisser » est actif) et,
// selon le profil, une ou deux copies nettes aux extrémités. Les poids somment
// à 1 : la moyenne pondérée, en lumière linéaire, conserve l'énergie.

export const TAPS_PER_PASS = 32
export const MAX_COPIES = 256

export type Style = 'doux' | 'foret' | 'file' | 'tourbillon' | 'perso'
export type Profile = 'uniforme' | 'debut' | 'fin' | 'debutFin' | 'trainee'
export type Anchor = 'debut' | 'milieu' | 'fin'

/** Forme du geste. Distances en % de la diagonale de l'image. */
export interface Gesture {
  /** Dérive principale (%), le long de l'angle. */
  drift: number
  /** 0 = vitesse constante, 1 = forte accélération puis décélération. */
  ease: number
  /** Courbure aléatoire de la dérive, 0..1. */
  bend: number
  /** Boucles : rayon (%), tours, phase (°), irrégularité 0..1. */
  loopRadius: number
  loopTurns: number
  loopPhase: number
  loopVariation: number
  /** Tremblé : amplitude (%), ondulations pendant la pose. */
  shake: number
  shakeFreq: number
  /** Rotation totale (°) et zoom total (%) autour du centre. */
  rotation: number
  zoom: number
}

export interface PathSettings extends Gesture {
  /** Direction de la dérive (°, 0 = vers la droite, y vers le bas). */
  angle: number
  /** Échelle de tout le mouvement (1 = 100 %). */
  intensity: number
  /** Point de la trajectoire qui reste en place. */
  anchor: Anchor
  seed: number
  /** Évolution dans le temps (/s) : le tremblé, la courbe et les boucles avancent. */
  evolution: number
  time: number
}

/** Points de départ. « Personnalisé » lit les curseurs (défauts = Forêt). */
export const PRESETS: Record<Exclude<Style, 'perso'>, Gesture> = {
  doux: { drift: 1.2, ease: 0.6, bend: 0.2, loopRadius: 0, loopTurns: 0, loopPhase: 0, loopVariation: 0, shake: 0.15, shakeFreq: 8, rotation: 0, zoom: 0 },
  foret: { drift: 2.8, ease: 0.7, bend: 0.35, loopRadius: 0.2, loopTurns: 7, loopPhase: 0, loopVariation: 0.8, shake: 0.45, shakeFreq: 14, rotation: 0, zoom: 0 },
  file: { drift: 8, ease: 0.25, bend: 0.1, loopRadius: 0, loopTurns: 0, loopPhase: 0, loopVariation: 0, shake: 0.1, shakeFreq: 5, rotation: 0, zoom: 0 },
  tourbillon: { drift: 0.8, ease: 0.4, bend: 0.2, loopRadius: 0.9, loopTurns: 3, loopPhase: 0, loopVariation: 0.5, shake: 0.25, shakeFreq: 10, rotation: 4, zoom: 0 },
}

/** Transformation à un instant : décalage (fraction de diagonale), angle (rad), log du zoom. */
export interface Xf {
  x: number
  y: number
  theta: number
  logZoom: number
}

export interface Tap {
  /** Début, milieu et fin du segment (identiques pour une copie nette). */
  a: Xf
  m: Xf
  b: Xf
  w: number
}

export interface Weights {
  /** Poids des n segments. */
  trail: number[]
  /** Copies nettes au début et à la fin. */
  start: number
  end: number
}

const TAU = Math.PI * 2

// ---------------------------------------------------------------------------
// Bruit 1D stable par graine

function hash(i: number, seed: number): number {
  let h = Math.imul(i | 0, 0x27d4eb2d) ^ Math.imul((seed | 0) + 0x9e3779b9, 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d)
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39)
  h ^= h >>> 15
  return (h >>> 0) / 4294967295
}

/** Bruit de valeur lissé (quintique), dans [-1, 1]. */
export function valueNoise(x: number, seed: number): number {
  const i = Math.floor(x)
  const f = x - i
  const u = f * f * f * (f * (f * 6 - 15) + 10)
  const a = hash(i, seed) * 2 - 1
  const b = hash(i + 1, seed) * 2 - 1
  return a + (b - a) * u
}

/** Trois octaves, dans [-1, 1] : des ondulations irrégulières (petits tourbillons). */
export function fbm(x: number, seed: number): number {
  return (valueNoise(x, seed) + 0.5 * valueNoise(x * 2.03 + 17.3, seed + 7919) + 0.25 * valueNoise(x * 4.11 + 41.7, seed + 15887)) / 1.75
}

/**
 * Loi de position d'un geste qui accélère puis ralentit : e(0)=0, e(½)=½, e(1)=1.
 * ease 0 → linéaire ; ease 1 → vitesse au milieu ×4, quasi nulle aux extrémités.
 */
export function easeInOut(s: number, ease: number): number {
  const p = 1 + 3 * Math.min(1, Math.max(0, ease))
  const a = Math.pow(Math.min(1, Math.max(0, s)), p)
  const b = Math.pow(Math.min(1, Math.max(0, 1 - s)), p)
  return a / (a + b)
}

// ---------------------------------------------------------------------------
// Trajectoire

/** Transformation brute à l'instant s (sans ancrage). */
export function pathAt(s: number, p: PathSettings): Xf {
  const k = p.intensity
  const drift = p.evolution * p.time
  const d = p.drift / 100
  const a = (p.angle * Math.PI) / 180
  const dir = [Math.cos(a), Math.sin(a)]
  const perp = [-dir[1], dir[0]]

  // Dérive : position le long de l'axe selon l'élan, plus une courbure douce.
  const e = easeInOut(s, p.ease)
  const side = d * p.bend * 0.5 * valueNoise(e * 1.5 + drift * 0.5 + 3.7, p.seed + 31)
  let x = d * e * dir[0] + side * perp[0]
  let y = d * e * dir[1] + side * perp[1]

  // Boucles irrégulières : rayon et phase qui varient d'un tour à l'autre.
  if (p.loopRadius > 0) {
    const turn = s * Math.max(p.loopTurns, 1) + drift
    const v = p.loopVariation
    const phi = (p.loopPhase * Math.PI) / 180 + TAU * drift + TAU * p.loopTurns * s + v * 1.5 * valueNoise(turn * 1.7, p.seed + 211)
    const r = (p.loopRadius / 100) * Math.max(0, 1 + v * fbm(turn, p.seed + 101))
    x += r * Math.cos(phi)
    y += r * Math.sin(phi)
  }

  // Tremblé : main qui vibre, uniforme dans le temps.
  if (p.shake > 0) {
    const u = s * p.shakeFreq + drift
    x += (p.shake / 100) * fbm(u, p.seed)
    y += (p.shake / 100) * fbm(u, p.seed + 1)
  }

  const theta = ((p.rotation * Math.PI) / 180) * e
  const logZoom = Math.log(Math.max(0.05, 1 + p.zoom / 100)) * e
  return { x: x * k, y: y * k, theta: theta * k, logZoom: logZoom * k }
}

export function anchorS(anchor: Anchor): number {
  return anchor === 'debut' ? 0 : anchor === 'fin' ? 1 : 0.5
}

/** n+1 nœuds régulièrement espacés dans le temps, le point d'ancrage ramené à l'identité. */
export function trajectory(p: PathSettings, n: number): Xf[] {
  const o = pathAt(anchorS(p.anchor), p)
  const nodes: Xf[] = []
  for (let k = 0; k <= n; k++) {
    const q = pathAt(k / n, p)
    nodes.push({ x: q.x - o.x, y: q.y - o.y, theta: q.theta - o.theta, logZoom: q.logZoom - o.logZoom })
  }
  return nodes
}

// ---------------------------------------------------------------------------
// Profil d'exposition

/**
 * Poids des n segments et des copies nettes, de somme 1.
 * `ghost` (0..1) : part de l'exposition donnée aux extrémités (début / fin /
 * les deux), ou raideur de la décroissance pour la traînée.
 */
export function exposureWeights(profile: Profile, n: number, ghost: number): Weights {
  const g = Math.min(1, Math.max(0, ghost))
  let trail = new Array<number>(n).fill(1)
  let start = 0
  let end = 0
  if (profile === 'trainee') {
    const k = 8 * g
    trail = trail.map((_, i) => Math.exp((-k * (i + 0.5)) / n))
  } else if (profile !== 'uniforme') {
    if (profile === 'debut') start = g
    else if (profile === 'fin') end = g
    else start = end = g / 2
    const sum = trail.reduce((a, b) => a + b, 0)
    trail = trail.map((w) => (w / sum) * (1 - g))
  }
  const total = trail.reduce((a, b) => a + b, 0) + start + end
  return { trail: trail.map((w) => w / total), start: start / total, end: end / total }
}

// ---------------------------------------------------------------------------
// Échantillons envoyés au shader

export function buildTaps(p: PathSettings, copies: number, profile: Profile, ghost: number): Tap[] {
  const n = Math.max(1, Math.min(MAX_COPIES, Math.round(copies)))
  // Nœuds aux demi-pas : début, milieu et fin de chaque segment.
  const nodes = trajectory(p, 2 * n)
  const w = exposureWeights(profile, n, ghost)
  const taps: Tap[] = []
  if (w.start > 0) taps.push({ a: nodes[0], m: nodes[0], b: nodes[0], w: w.start })
  w.trail.forEach((wk, k) => {
    if (wk > 0) taps.push({ a: nodes[2 * k], m: nodes[2 * k + 1], b: nodes[2 * k + 2], w: wk })
  })
  if (w.end > 0) taps.push({ a: nodes[2 * n], m: nodes[2 * n], b: nodes[2 * n], w: w.end })
  return taps
}

/** Nombre de passes d'accumulation (≤ TAPS_PER_PASS échantillons chacune). */
export function passCount(tapCount: number): number {
  return Math.max(1, Math.ceil(tapCount / TAPS_PER_PASS))
}

/** Nombre effectif de copies : 1 / Σw² (= n pour des poids égaux). */
export function effectiveCount(taps: Tap[]): number {
  const s2 = taps.reduce((a, t) => a + t.w * t.w, 0)
  return s2 > 0 ? 1 / s2 : 1
}

/** Plus long segment, en fraction de diagonale (déplacement seul). */
export function maxSegment(taps: Tap[]): number {
  return taps.reduce((m, t) => Math.max(m, Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y)), 0)
}

/**
 * Position dans un segment, j ∈ [0,1] : parabole passant par début, milieu et
 * fin (même formule que le shader). Les courbes (tremblé, boucles) restent
 * courbes entre deux copies au lieu de devenir des cordes.
 */
export function tapAt(t: Tap, j: number): Xf {
  const l0 = 2 * (j - 0.5) * (j - 1)
  const l1 = -4 * j * (j - 1)
  const l2 = 2 * j * (j - 0.5)
  const f = (k: keyof Xf) => t.a[k] * l0 + t.m[k] * l1 + t.b[k] * l2
  return { x: f('x'), y: f('y'), theta: f('theta'), logZoom: f('logZoom') }
}

/** Uniforms de la tranche `iteration` : vec4 u_tapA/M/B[32], float u_tapW[32], int u_tapCount. */
export function chunkUniforms(
  taps: Tap[],
  iteration: number,
): { u_tapA: number[]; u_tapM: number[]; u_tapB: number[]; u_tapW: number[]; u_tapCount: number } {
  const A = new Array<number>(TAPS_PER_PASS * 4).fill(0)
  const M = new Array<number>(TAPS_PER_PASS * 4).fill(0)
  const B = new Array<number>(TAPS_PER_PASS * 4).fill(0)
  const W = new Array<number>(TAPS_PER_PASS).fill(0)
  const chunk = taps.slice(iteration * TAPS_PER_PASS, (iteration + 1) * TAPS_PER_PASS)
  chunk.forEach((t, i) => {
    A.splice(i * 4, 4, t.a.x, t.a.y, t.a.theta, t.a.logZoom)
    M.splice(i * 4, 4, t.m.x, t.m.y, t.m.theta, t.m.logZoom)
    B.splice(i * 4, 4, t.b.x, t.b.y, t.b.theta, t.b.logZoom)
    W[i] = t.w
  })
  return { u_tapA: A, u_tapM: M, u_tapB: B, u_tapW: W, u_tapCount: chunk.length }
}
