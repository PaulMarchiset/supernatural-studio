import { beforeEach, describe, expect, it } from 'vitest'

import {
  buildField,
  buildFieldSteps,
  clearFieldCache,
  fieldSize,
  fieldToRgba,
  runSliced,
  splitProgress,
  strokeDabs,
  type Field,
} from './field'
import { parseStrokes, type Stroke, type StrokeMode } from './strokes'

// Image 200×100 → grille 200×100 (échelle 1 : une cellule = un pixel image).
const IMG = { imageWidth: 200, imageHeight: 100 }

const at = (f: Field, x: number, y: number) => {
  const i = Math.round(y) * f.width + Math.round(x)
  return { dx: f.dx[i], dy: f.dy[i], frz: f.frz[i] }
}

/** Trait immobile répété n fois (pinceau maintenu), centre en px image. */
function hold(mode: StrokeMode, x: number, y: number, n = 10, size = 40, strength = 1): Stroke {
  const p = { x: (x + 0.5) / 200, y: (y + 0.5) / 100, pressure: 1 }
  return { mode, size, strength, points: Array.from({ length: n }, () => p) }
}

/** Trait horizontal de (x0, y) à (x1, y), px image. */
function line(mode: StrokeMode, x0: number, x1: number, y: number, size = 40, strength = 1): Stroke {
  const pts = []
  for (let x = x0; x <= x1; x += 2) pts.push({ x: (x + 0.5) / 200, y: (y + 0.5) / 100, pressure: 1 })
  return { mode, size, strength, points: pts }
}

beforeEach(() => clearFieldCache())

describe('liquify : grille', () => {
  it('plafonne le côté long', () => {
    expect(fieldSize(6000, 4000, 1024)).toEqual([1024, 683, 1024 / 6000])
    expect(fieldSize(300, 200, 1024)).toEqual([300, 200, 1])
  })
  it('sans trait : champ nul', () => {
    const f = buildField([], IMG)
    expect(f.dx.every((v) => v === 0) && f.dy.every((v) => v === 0)).toBe(true)
  })
  it('ignore les traits invalides', () => {
    expect(parseStrokes([{ mode: 'nope', points: [], size: 1, strength: 1 }, null, 3, hold('push', 10, 10)])).toHaveLength(1)
    expect(parseStrokes('x')).toEqual([])
  })
})

describe('liquify : modes', () => {
  it('pousser : le contenu suit le pinceau (la sortie lit en arrière)', () => {
    const f = buildField([line('push', 60, 120, 50)], IMG)
    const c = at(f, 120, 50)
    expect(c.dx).toBeLessThan(-10)
    expect(Math.abs(c.dy)).toBeLessThan(1)
    // Hors du rayon : intact.
    expect(at(f, 120, 5).dx).toBe(0)
    expect(at(f, 190, 50).dx).toBe(0)
  })

  it('pousser : déplacement exprimé en px image (échelle de la grille)', () => {
    const big = { imageWidth: 2000, imageHeight: 1000, maxSide: 200 } // échelle 0,1
    const s: Stroke = { mode: 'push', size: 400, strength: 1, points: [] }
    for (let x = 600; x <= 1200; x += 20) s.points.push({ x: x / 2000, y: 0.5, pressure: 1 })
    const f = buildField([s], big)
    const rgba = fieldToRgba(f)
    const i = (50 * f.width + 120) * 4
    // Environ −600 px image au centre du trait (le contenu a suivi le pinceau sur 600 px).
    expect(rgba[i]).toBeLessThan(-300)
    expect(rgba[i]).toBeGreaterThan(-700)
  })

  it('tourner ↻ : sous le centre, la sortie lit vers la droite ; ↺ l’inverse', () => {
    const cw = buildField([hold('twirl-cw', 100, 50)], IMG)
    const ccw = buildField([hold('twirl-ccw', 100, 50)], IMG)
    const below = at(cw, 100, 60)
    expect(below.dx).toBeGreaterThan(0.5)
    expect(at(ccw, 100, 60).dx).toBeLessThan(-0.5)
    // Le centre ne bouge pas, le déplacement est tangentiel.
    expect(Math.abs(at(cw, 100, 50).dx) + Math.abs(at(cw, 100, 50).dy)).toBeLessThan(1e-3)
    expect(Math.abs(below.dy)).toBeLessThan(Math.abs(below.dx))
  })

  it('contracter lit plus loin du centre, dilater plus près', () => {
    const pk = buildField([hold('pucker', 100, 50)], IMG)
    const bl = buildField([hold('bloat', 100, 50)], IMG)
    expect(at(pk, 110, 50).dx).toBeGreaterThan(0.2)
    expect(at(pk, 90, 50).dx).toBeLessThan(-0.2)
    expect(at(bl, 110, 50).dx).toBeLessThan(-0.2)
    expect(at(pk, 100, 40).dy).toBeLessThan(-0.2)
  })

  it('reconstruire ramène vers zéro', () => {
    const push = line('push', 60, 120, 50)
    const before = at(buildField([push], IMG), 110, 50).dx
    const after = at(buildField([push, hold('reconstruct', 110, 50, 30)], IMG), 110, 50).dx
    expect(Math.abs(after)).toBeLessThan(Math.abs(before) * 0.2)
  })

  it('geler protège, dégeler libère', () => {
    const freeze = hold('freeze', 110, 50, 4)
    const push = line('push', 60, 140, 50)
    const frozen = buildField([freeze, push], IMG)
    expect(at(frozen, 110, 50).frz).toBe(1)
    expect(at(frozen, 110, 50).dx).toBeCloseTo(0, 5)
    // À côté du gel, la poussée agit.
    expect(at(frozen, 135, 50).dx).toBeLessThan(-5)
    const thawed = buildField([freeze, hold('thaw', 110, 50, 4), push], IMG)
    expect(at(thawed, 110, 50).frz).toBe(0)
    expect(at(thawed, 110, 50).dx).toBeLessThan(-5)
  })

  it('la pression module la force', () => {
    const s = hold('pucker', 100, 50)
    const soft: Stroke = { ...s, points: s.points.map((p) => ({ ...p, pressure: 0.3 })) }
    expect(at(buildField([soft], IMG), 110, 50).dx).toBeLessThan(at(buildField([s], IMG), 110, 50).dx)
  })
})

describe('liquify : progression', () => {
  const a = line('push', 20, 80, 30)
  const b = line('push', 120, 180, 70)

  it('découpe la progression', () => {
    expect(splitProgress(4, 1)).toEqual({ full: 4, fraction: 0 })
    expect(splitProgress(4, 0)).toEqual({ full: 0, fraction: 0 })
    expect(splitProgress(4, 0.5)).toEqual({ full: 2, fraction: 0 })
    const s = splitProgress(4, 0.6)
    expect(s.full).toBe(2)
    expect(s.fraction).toBeCloseTo(0.4)
  })

  it('0 = rien, 0,5 = premier trait seul, 1 = tout', () => {
    const none = buildField([a, b], { ...IMG, progress: 0 })
    expect(none.dx.every((v) => v === 0)).toBe(true)
    const half = buildField([a, b], { ...IMG, progress: 0.5 })
    expect(at(half, 80, 30).dx).toBeLessThan(-5)
    expect(at(half, 180, 70).dx).toBe(0)
    const all = buildField([a, b], { ...IMG, progress: 1 })
    expect(at(all, 180, 70).dx).toBeLessThan(-5)
  })

  it('le dernier trait est rejoué partiellement', () => {
    const p = buildField([a, b], { ...IMG, progress: 0.75 })
    // La moitié du second trait : déformation vers x ≈ 150, rien encore en fin de trait.
    expect(at(p, 150, 70).dx).toBeLessThan(-5)
    expect(Math.abs(at(p, 180, 70).dx)).toBeLessThan(Math.abs(at(buildField([a, b], IMG), 180, 70).dx) * 0.2)
  })

  it('le cache par préfixe donne le même résultat que sans cache', () => {
    const c = hold('twirl-cw', 100, 50)
    buildField([a, b], IMG)
    const cached = buildField([a, b, c], IMG)
    clearFieldCache()
    const fresh = buildField([a, b, c], IMG)
    expect([...cached.dx]).toEqual([...fresh.dx])
    expect([...cached.dy]).toEqual([...fresh.dy])
    // Trait en cours de tracé : le dernier change, le préfixe est réutilisé.
    const grown = { ...c, points: [...c.points, ...c.points] }
    const g1 = buildField([a, b, grown], IMG)
    clearFieldCache()
    const g2 = buildField([a, b, grown], IMG)
    expect([...g1.dx]).toEqual([...g2.dx])
  })
})

describe('liquify : calcul découpé', () => {
  it('synchrone s’il est court, sinon Promise au même résultat', async () => {
    const strokes = [line('push', 20, 180, 50), hold('twirl-cw', 100, 50, 20)]
    const direct = buildField(strokes, IMG)
    clearFieldCache()
    expect(runSliced(buildFieldSteps(strokes, IMG), 1000)).not.toBeInstanceOf(Promise)
    clearFieldCache()
    const sliced = runSliced(buildFieldSteps(strokes, IMG), 0, 0)
    expect(sliced).toBeInstanceOf(Promise)
    expect([...(await sliced).dx]).toEqual([...direct.dx])
  })
})

describe('liquify : touches', () => {
  it('un pinceau immobile donne une touche par point (sauf pousser)', () => {
    expect(strokeDabs(hold('twirl-cw', 50, 50, 5), 200, 100, 1)).toHaveLength(5)
    expect(strokeDabs(hold('push', 50, 50, 5), 200, 100, 1)).toHaveLength(0)
  })
  it('espacement régulier le long du trait', () => {
    const s: Stroke = { mode: 'push', size: 40, strength: 1, points: [{ x: 0.1, y: 0.5, pressure: 1 }, { x: 0.6, y: 0.5, pressure: 1 }] }
    const d = strokeDabs(s, 200, 100, 1)
    // 100 px, rayon 20, espacement 5 px → 20 touches de 5 px.
    expect(d).toHaveLength(20)
    expect(d.reduce((sum, x) => sum + x.mx, 0)).toBeCloseTo(100)
  })
})
