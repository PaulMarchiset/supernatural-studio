// Construction du champ de déplacement à partir des traits. Pur (pas de GL).
//
// Le champ est une grille de cellules (côté long ≤ maxSide). Chaque cellule
// stocke un déplacement D « inverse » : le pixel de sortie x montre l'entrée
// en x + D(x). Chaque touche (dab) du pinceau définit une petite déformation
// locale o(x) ; on la compose avec le champ existant :
//   D'(x) = o(x) + D(x + o(x))
// ce qui donne des déformations cohérentes quand on repasse sur une zone.
// Le gel F (0..1) protège les cellules : D' = D + (1 − F)·(D' − D).
//
// Sortie : RGBA float, R/G = déplacement en pixels de l'image pleine
// résolution, B = gel, A = 0.

import { STROKE_MODES, type Stroke, type StrokePoint } from './strokes'

export const DEFAULT_MAX_SIDE = 1024

/** Rotation max par touche (rad), facteur de contraction / dilatation, de reconstruction. */
const TWIRL = 0.1
const PUCKER = 0.05
const RECONSTRUCT = 0.2
/** Espacement des touches le long du trait, en fraction du rayon. */
const SPACING = 0.25

export interface FieldOptions {
  /** Taille de l'image pleine résolution (les tailles de pinceau sont en px image). */
  imageWidth: number
  imageHeight: number
  /** 0..1 : rejoue les traits dans l'ordre, le dernier partiellement. */
  progress?: number
  /** Côté long max de la grille. */
  maxSide?: number
}

export interface Field {
  width: number
  height: number
  /** Cellules par pixel image. */
  scale: number
  /** Déplacement en cellules et gel, une valeur par cellule. */
  dx: Float32Array
  dy: Float32Array
  frz: Float32Array
}

export function fieldSize(imageWidth: number, imageHeight: number, maxSide = DEFAULT_MAX_SIDE): [number, number, number] {
  const scale = Math.min(1, maxSide / Math.max(imageWidth, imageHeight))
  return [Math.max(1, Math.round(imageWidth * scale)), Math.max(1, Math.round(imageHeight * scale)), scale]
}

export function emptyField(width: number, height: number, scale: number): Field {
  const n = width * height
  return { width, height, scale, dx: new Float32Array(n), dy: new Float32Array(n), frz: new Float32Array(n) }
}

function cloneField(f: Field): Field {
  return { ...f, dx: f.dx.slice(), dy: f.dy.slice(), frz: f.frz.slice() }
}

// --- touches -------------------------------------------------------------------

/** Touche : centre en coordonnées de cellule (centre de la cellule i = i), mouvement (push). */
export interface Dab {
  x: number
  y: number
  mx: number
  my: number
  pressure: number
}

const pressureOf = (p: StrokePoint) => (Number.isFinite(p.pressure) ? Math.min(1, Math.max(0, p.pressure)) : 1)

/** Rayon du pinceau en cellules. */
export function strokeRadius(stroke: Stroke, scale: number): number {
  return Math.max(1, (stroke.size / 2) * scale)
}

/**
 * Rééchantillonne un trait en touches régulières. Deux points confondus
 * (pinceau immobile, points ajoutés par l'outil à intervalle régulier)
 * donnent une touche : tourner / contracter / dilater s'accumulent sur place.
 */
export function strokeDabs(stroke: Stroke, width: number, height: number, scale: number): Dab[] {
  const pts = stroke.points
  if (pts.length === 0) return []
  const spacing = Math.max(0.5, strokeRadius(stroke, scale) * SPACING)
  const cell = (p: StrokePoint): [number, number] => [p.x * width - 0.5, p.y * height - 0.5]
  const push = stroke.mode === 'push'
  const dabs: Dab[] = []
  let [ax, ay] = cell(pts[0])
  if (!push) dabs.push({ x: ax, y: ay, mx: 0, my: 0, pressure: pressureOf(pts[0]) })
  for (let i = 1; i < pts.length; i++) {
    const [bx, by] = cell(pts[i])
    const pa = pressureOf(pts[i - 1])
    const pb = pressureOf(pts[i])
    const dist = Math.hypot(bx - ax, by - ay)
    const n = Math.max(1, Math.ceil(dist / spacing))
    const mx = (bx - ax) / n
    const my = (by - ay) / n
    if (!(push && dist === 0)) {
      for (let k = 1; k <= n; k++) {
        const t = k / n
        // Une touche de poussée est centrée au départ de son mouvement.
        const u = push ? (k - 1) / n : t
        dabs.push({ x: ax + (bx - ax) * u, y: ay + (by - ay) * u, mx, my, pressure: pa + (pb - pa) * t })
      }
    }
    ax = bx
    ay = by
  }
  return dabs
}

/** Région du champ recopiée avant une touche (réutilisée d'une touche à l'autre). */
let scratchX = new Float32Array(0)
let scratchY = new Float32Array(0)

/** Applique une touche au champ (en place). */
export function applyDab(f: Field, mode: Stroke['mode'], radius: number, strength: number, d: Dab): void {
  const { width: W, height: H } = f
  const R = radius
  const x0 = Math.max(0, Math.floor(d.x - R))
  const x1 = Math.min(W - 1, Math.ceil(d.x + R))
  const y0 = Math.max(0, Math.floor(d.y - R))
  const y1 = Math.min(H - 1, Math.ceil(d.y + R))
  if (x0 > x1 || y0 > y1) return
  const amount = strength * d.pressure
  if (amount <= 0) return
  const R2 = R * R

  if (mode === 'freeze' || mode === 'thaw' || mode === 'reconstruct') {
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const r2 = (x - d.x) ** 2 + (y - d.y) ** 2
        if (r2 >= R2) continue
        const w = (1 - r2 / R2) ** 2 * amount
        const i = y * W + x
        if (mode === 'freeze') f.frz[i] = Math.min(1, f.frz[i] + w)
        else if (mode === 'thaw') f.frz[i] = Math.max(0, f.frz[i] - w)
        else {
          const k = 1 - Math.min(1, w * RECONSTRUCT) * (1 - f.frz[i])
          f.dx[i] *= k
          f.dy[i] *= k
        }
      }
    }
    return
  }

  // Déformation locale o(x) : amplitude max pour borner la région à recopier.
  let maxO: number
  if (mode === 'push') maxO = Math.hypot(d.mx, d.my) * amount
  else if (mode === 'pucker' || mode === 'bloat') maxO = R * PUCKER * amount
  else maxO = R * TWIRL * amount
  const m = Math.ceil(maxO) + 2
  const rx0 = Math.max(0, x0 - m)
  const ry0 = Math.max(0, y0 - m)
  const rx1 = Math.min(W - 1, x1 + m)
  const ry1 = Math.min(H - 1, y1 + m)
  const rw = rx1 - rx0 + 1
  const rh = ry1 - ry0 + 1
  if (scratchX.length < rw * rh) {
    scratchX = new Float32Array(rw * rh)
    scratchY = new Float32Array(rw * rh)
  }
  const sx = scratchX
  const sy = scratchY
  for (let y = ry0; y <= ry1; y++) {
    const s = y * W + rx0
    sx.set(f.dx.subarray(s, s + rw), (y - ry0) * rw)
    sy.set(f.dy.subarray(s, s + rw), (y - ry0) * rw)
  }

  const kind = mode === 'push' ? 0 : mode === 'pucker' || mode === 'bloat' ? 1 : 2
  const sign = mode === 'twirl-ccw' || mode === 'bloat' ? -1 : 1
  const { dx, dy, frz } = f
  const maxX = W - 1
  const maxY = H - 1
  for (let y = y0; y <= y1; y++) {
    const ry = y - d.y
    const ry2 = ry * ry
    for (let x = x0; x <= x1; x++) {
      const rx = x - d.x
      const r2 = rx * rx + ry2
      if (r2 >= R2) continue
      const q = 1 - r2 / R2
      const w = q * q * amount
      let ox: number
      let oy: number
      if (kind === 0) {
        // Pousser : le contenu suit le pinceau, la sortie lit en arrière du mouvement.
        ox = -d.mx * w
        oy = -d.my * w
      } else if (kind === 1) {
        // Contracter : la sortie lit plus loin du centre (dilater : plus près).
        const k = sign * PUCKER * w
        ox = rx * k
        oy = ry * k
      } else {
        // Rotation du contenu de +θ (sens horaire à l'écran, y vers le bas) :
        // la sortie lit en Rot(−θ)(x − c).
        const th = sign * TWIRL * w
        const c = Math.cos(th)
        const s = Math.sin(th)
        ox = rx * c + ry * s - rx
        oy = -rx * s + ry * c - ry
      }
      // D'(x) = o + D(x + o), bilinéaire dans la région recopiée (bords répétés).
      let px = x + ox
      let py = y + oy
      px = px < 0 ? 0 : px > maxX ? maxX : px
      py = py < 0 ? 0 : py > maxY ? maxY : py
      const ix0 = Math.floor(px)
      const iy0 = Math.floor(py)
      const fx = px - ix0
      const fy = py - iy0
      const a = (iy0 - ry0) * rw + (ix0 - rx0)
      const b = ix0 < maxX ? a + 1 : a
      const c = iy0 < maxY ? a + rw : a
      const e = ix0 < maxX ? c + 1 : c
      const tx = sx[a] + (sx[b] - sx[a]) * fx
      const bx = sx[c] + (sx[e] - sx[c]) * fx
      const ty = sy[a] + (sy[b] - sy[a]) * fx
      const by = sy[c] + (sy[e] - sy[c]) * fx
      const nx = ox + tx + (bx - tx) * fy
      const ny = oy + ty + (by - ty) * fy
      const i = y * W + x
      const keep = frz[i]
      if (keep === 0) {
        dx[i] = nx
        dy[i] = ny
      } else {
        const j = (y - ry0) * rw + (x - rx0)
        dx[i] = nx + (sx[j] - nx) * keep
        dy[i] = ny + (sy[j] - ny) * keep
      }
    }
  }
}

// --- hachage et cache par préfixe -------------------------------------------------

const strokeHashes = new WeakMap<object, string>()

/** FNV-1a 32 bits sur deux graines (≈ 64 bits). */
export function hashString(s: string): string {
  let a = 0x811c9dc5
  let b = 0x01000193 ^ 0x5bd1e995
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    a = Math.imul(a ^ c, 0x01000193)
    b = Math.imul(b ^ c, 0x5bd1e995) ^ (b >>> 15)
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36)
}

export function strokeHash(s: Stroke): string {
  let h = strokeHashes.get(s)
  if (!h) {
    h = hashString(JSON.stringify([s.mode, s.size, s.strength, s.points]))
    strokeHashes.set(s, h)
  }
  return h
}

/** Hachages cumulés : prefix[j] identifie les j premiers traits. */
export function prefixHashes(strokes: Stroke[]): string[] {
  const out = ['0']
  for (const s of strokes) out.push(hashString(out[out.length - 1] + ':' + strokeHash(s)))
  return out
}

/** Découpe la progression : `full` traits complets puis une fraction du suivant. */
export function splitProgress(count: number, progress: number): { full: number; fraction: number } {
  const p = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 1)) * count
  const full = Math.min(count, Math.floor(p + 1e-9))
  return { full, fraction: full < count ? p - full : 0 }
}

// Deux caches, pour que tracer et animer ne recalculent pas tout :
// - instantanés « après j traits complets » (LRU, clé = hachage du préfixe) ;
// - reprise du dernier trait : état après ses n premières touches. Un trait en
//   cours de tracé ne fait que s'allonger (ses touches existantes ne changent
//   pas) et la progression avance touche par touche : on reprend là où on était.
const SNAPSHOTS = 4
const snapshots = new Map<string, Field>()
let resume: { key: string; dabs: Dab[]; field: Field } | null = null

function remember(key: string, f: Field): void {
  snapshots.delete(key)
  snapshots.set(key, cloneField(f))
  while (snapshots.size > SNAPSHOTS) snapshots.delete(snapshots.keys().next().value!)
}

function recall(key: string): Field | undefined {
  const snap = snapshots.get(key)
  if (snap) {
    snapshots.delete(key)
    snapshots.set(key, snap)
  }
  return snap
}

export function clearFieldCache(): void {
  snapshots.clear()
  resume = null
}

const sameDab = (a: Dab, b: Dab) => a.x === b.x && a.y === b.y && a.mx === b.mx && a.my === b.my && a.pressure === b.pressure

/** Nombre de touches de `resume` réutilisables pour ce trait (0 si aucune). */
function resumable(key: string, dabs: Dab[], n: number): number {
  if (!resume || resume.key !== key) return 0
  const r = resume.dabs
  if (r.length > n) return 0
  for (let i = r.length - 1; i >= 0; i--) if (!sameDab(r[i], dabs[i])) return 0
  return r.length
}

/**
 * Construit le champ (grille en cellules). Le champ renvoyé peut être partagé
 * avec le cache : ne pas le modifier.
 */
export function buildField(strokes: Stroke[], opts: FieldOptions): Field {
  const g = buildFieldSteps(strokes, opts)
  for (;;) {
    const r = g.next()
    if (r.done) return r.value
  }
}

/** Même calcul, découpé : rend la main après chaque touche (voir `buildFieldSliced`). */
export function* buildFieldSteps(strokes: Stroke[], opts: FieldOptions): Generator<void, Field> {
  const [W, H, scale] = fieldSize(opts.imageWidth, opts.imageHeight, opts.maxSide)
  const valid = strokes.filter((s) => STROKE_MODES.includes(s.mode))
  const { full, fraction } = splitProgress(valid.length, opts.progress ?? 1)
  const prefix = prefixHashes(valid)
  const dims = `${W}x${H}:${scale}`
  const tailKey = (j: number) => {
    const s = valid[j]
    return `${dims}|${prefix[j]}|${s.mode}|${s.size}|${s.strength}`
  }
  const dabsOf = (j: number) => strokeDabs(valid[j], W, H, scale)

  /** État après j traits complets (copie modifiable). */
  const stateAfter = function* (j: number): Generator<void, Field> {
    let start = 0
    let f: Field | null = null
    for (let i = j; i > 0 && !f; i--) {
      const snap = recall(`${dims}|${prefix[i]}`)
      if (snap) {
        f = cloneField(snap)
        start = i
      } else if (resume && resume.key === tailKey(i - 1)) {
        const d = dabsOf(i - 1)
        if (resumable(resume.key, d, d.length) === d.length) {
          f = cloneField(resume.field)
          start = i
        }
      }
    }
    f ??= emptyField(W, H, scale)
    for (let i = start; i < j; i++) {
      const d = dabsOf(i)
      yield* strokeSteps(f, valid[i], d.length, d)
    }
    if (j > start) remember(`${dims}|${prefix[j]}`, f)
    return f
  }

  // Le dernier trait rejoué (partiel, ou complet en fin de progression) passe par la reprise.
  const tail = fraction > 0 ? full : full - 1
  if (tail < 0) return emptyField(W, H, scale)
  const key = tailKey(tail)
  const dabs = dabsOf(tail)
  const n = fraction > 0 ? Math.round(fraction * dabs.length) : dabs.length
  const from = resumable(key, dabs, n)
  const f = from > 0 ? cloneField(resume!.field) : yield* stateAfter(tail)
  yield* strokeSteps(f, valid[tail], n, dabs, from)
  resume = { key, dabs: dabs.slice(0, n), field: f }
  return f
}

function* strokeSteps(f: Field, stroke: Stroke, n: number, dabs: Dab[], from = 0): Generator<void, void> {
  const R = strokeRadius(stroke, f.scale)
  const strength = Math.min(1, Math.max(0, stroke.strength))
  for (let i = from; i < n; i++) {
    applyDab(f, stroke.mode, R, strength, dabs[i])
    yield
  }
}

/**
 * Exécute un calcul découpé : synchrone s'il tient dans `syncMs`, sinon il
 * continue par tranches de `sliceMs` (Promise) pour ne pas figer l'interface.
 */
export function runSliced<T>(g: Generator<void, T>, syncMs = 40, sliceMs = 16): T | Promise<T> {
  const run = (budget: number): IteratorResult<void, T> => {
    const t0 = performance.now()
    let r = g.next()
    while (!r.done && performance.now() - t0 < budget) r = g.next()
    return r
  }
  const first = run(syncMs)
  if (first.done) return first.value
  return new Promise<T>((resolve, reject) => {
    const step = () => {
      try {
        const r = run(sliceMs)
        if (r.done) resolve(r.value)
        else setTimeout(step, 0)
      } catch (e) {
        reject(e)
      }
    }
    setTimeout(step, 0)
  })
}

/** Données de texture : RGBA float, déplacement en px image, gel en B. */
export function fieldToRgba(f: Field): Float32Array {
  const n = f.width * f.height
  const out = new Float32Array(n * 4)
  const k = 1 / f.scale
  for (let i = 0; i < n; i++) {
    out[i * 4] = f.dx[i] * k
    out[i * 4 + 1] = f.dy[i] * k
    out[i * 4 + 2] = f.frz[i]
  }
  return out
}
