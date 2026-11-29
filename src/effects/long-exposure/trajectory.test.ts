import { describe, expect, it } from 'vitest'

import def from './index'
import { settingsFromParams, tapsFor } from './params'
import {
  buildTaps,
  chunkUniforms,
  easeInOut,
  effectiveCount,
  exposureWeights,
  fbm,
  maxSegment,
  passCount,
  pathAt,
  PRESETS,
  TAPS_PER_PASS,
  tapAt,
  trajectory,
  valueNoise,
  type PathSettings,
  type Profile,
  type Style,
} from './trajectory'

const still: PathSettings = {
  drift: 0,
  ease: 0,
  bend: 0,
  loopRadius: 0,
  loopTurns: 0,
  loopPhase: 0,
  loopVariation: 0,
  shake: 0,
  shakeFreq: 4,
  rotation: 0,
  zoom: 0,
  angle: 0,
  intensity: 1,
  anchor: 'debut',
  seed: 1,
  evolution: 0,
  time: 0,
}
const sum = (a: number[]) => a.reduce((x, y) => x + y, 0)
const extent = (p: PathSettings) => Math.max(...trajectory(p, 128).map((n) => Math.hypot(n.x, n.y)))
const defaults = Object.fromEntries(Object.entries(def.params).map(([k, s]) => [k, s.default]))

describe('bruit', () => {
  it('est stable par graine, borné et continu', () => {
    for (let i = 0; i < 200; i++) {
      const x = i * 0.137
      expect(valueNoise(x, 3)).toBe(valueNoise(x, 3))
      expect(Math.abs(fbm(x, 3))).toBeLessThanOrEqual(1)
      expect(Math.abs(valueNoise(x + 1e-4, 3) - valueNoise(x, 3))).toBeLessThan(0.01)
    }
    expect(fbm(0.5, 1)).not.toBe(fbm(0.5, 2))
  })
})

describe('élan (vitesse variable)', () => {
  it('va de 0 à 1 en passant par ½, monotone', () => {
    for (const e of [0, 0.5, 1]) {
      expect(easeInOut(0, e)).toBe(0)
      expect(easeInOut(1, e)).toBe(1)
      expect(easeInOut(0.5, e)).toBeCloseTo(0.5)
      for (let i = 1; i <= 100; i++) expect(easeInOut(i / 100, e)).toBeGreaterThanOrEqual(easeInOut((i - 1) / 100, e))
    }
    expect(easeInOut(0.3, 0)).toBeCloseTo(0.3)
  })

  it('lent aux extrémités, rapide au milieu : les copies s’y accumulent en fantômes', () => {
    const t = buildTaps({ ...still, drift: 3, ease: 0.7 }, 64, 'uniforme', 0)
    const len = t.map((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y))
    expect(len[0]).toBeLessThan(len[32] / 10)
    expect(len[63]).toBeLessThan(len[32] / 10)
    // Sans élan : vitesse constante.
    const flat = buildTaps({ ...still, drift: 3 }, 64, 'uniforme', 0).map((x) => Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y))
    expect(flat[0]).toBeCloseTo(flat[32])
  })
})

describe('trajectoire', () => {
  it('dérive : en % de la diagonale, selon l’angle', () => {
    const nodes = trajectory({ ...still, drift: 4, angle: 90 }, 4)
    expect(nodes[0].x).toBeCloseTo(0)
    expect(nodes[4].x).toBeCloseTo(0)
    expect(nodes[4].y).toBeCloseTo(0.04)
    expect(nodes[2].y).toBeCloseTo(0.02)
  })

  it("ancrage : le point ancré reste à l'identité", () => {
    const p = { ...still, drift: 3, ease: 0.5, bend: 0.5, rotation: 30, zoom: 50, shake: 0.5, loopRadius: 0.3, loopTurns: 3 }
    for (const [anchor, k] of [['milieu', 4], ['fin', 8], ['debut', 0]] as const) {
      const n = trajectory({ ...p, anchor }, 8)[k]
      expect(n.x).toBeCloseTo(0)
      expect(n.y).toBeCloseTo(0)
      expect(n.theta).toBeCloseTo(0)
      expect(n.logZoom).toBeCloseTo(0)
    }
  })

  it('boucles : rayon r sans irrégularité, variable avec', () => {
    const p = { ...still, loopRadius: 1, loopTurns: 2 }
    for (let k = 0; k <= 16; k++) {
      const q = pathAt(k / 16, p)
      expect(Math.hypot(q.x, q.y)).toBeCloseTo(0.01)
    }
    const radii = Array.from({ length: 33 }, (_, k) => pathAt(k / 32, { ...p, loopVariation: 0.8 })).map((q) => Math.hypot(q.x, q.y))
    expect(Math.max(...radii) - Math.min(...radii)).toBeGreaterThan(0.002)
  })

  it('rotation et zoom suivent l’élan', () => {
    const q = pathAt(1, { ...still, rotation: 90, zoom: 100 })
    expect(q.theta).toBeCloseTo(Math.PI / 2)
    expect(Math.exp(q.logZoom)).toBeCloseTo(2)
    expect(Math.exp(pathAt(0.5, { ...still, zoom: 300 }).logZoom)).toBeCloseTo(2)
  })

  it('intensité : met tout le mouvement à l’échelle', () => {
    const p = { ...still, ...PRESETS.tourbillon }
    const full = trajectory(p, 16)
    const half = trajectory({ ...p, intensity: 0.5 }, 16)
    full.forEach((n, i) => {
      expect(half[i].x).toBeCloseTo(n.x / 2)
      expect(half[i].y).toBeCloseTo(n.y / 2)
      expect(half[i].theta).toBeCloseTo(n.theta / 2)
    })
    expect(extent({ ...p, intensity: 0 })).toBe(0)
  })

  it('tremblé : stable par graine, borné, différent selon la graine', () => {
    const p = { ...still, shake: 0.5 }
    const a = trajectory(p, 32)
    expect(trajectory(p, 32)).toEqual(a)
    expect(trajectory({ ...p, seed: 2 }, 32)).not.toEqual(a)
    for (const n of a) expect(Math.hypot(n.x, n.y)).toBeLessThanOrEqual(2 * 0.005 * Math.SQRT2 + 1e-12)
  })

  it('évolution : la trajectoire change avec le temps, sinon non', () => {
    const p = { ...still, ...PRESETS.foret }
    expect(trajectory({ ...p, time: 2 }, 16)).toEqual(trajectory(p, 16))
    expect(trajectory({ ...p, evolution: 0.5, time: 2 }, 16)).not.toEqual(trajectory({ ...p, evolution: 0.5 }, 16))
  })
})

describe('préréglages', () => {
  it('geste court : Doux et Forêt restent sous 5 % de la diagonale, Filé plus long', () => {
    expect(extent({ ...still, ...PRESETS.doux })).toBeLessThan(0.02)
    const foret = extent({ ...still, ...PRESETS.foret })
    expect(foret).toBeGreaterThan(0.015)
    expect(foret).toBeLessThan(0.05)
    expect(extent({ ...still, ...PRESETS.file })).toBeGreaterThan(foret)
  })

  it('« Personnalisé » part de Forêt', () => {
    const perso = settingsFromParams({ ...defaults, style: 'perso' }, 0)
    const foret = settingsFromParams(defaults, 0)
    expect(perso).toEqual(foret)
  })

  it('un préréglage ignore les curseurs personnalisés', () => {
    const a = settingsFromParams({ ...defaults, derive: 20 }, 0)
    expect(a.drift).toBe(PRESETS.foret.drift)
    expect(settingsFromParams({ ...defaults, style: 'perso', derive: 20 }, 0).drift).toBe(20)
  })

  it('pas de stries : segments jointifs, courbes fidèles même en pleine résolution', () => {
    const diag = Math.hypot(6192, 4128) // RAW a6700
    for (const style of ['doux', 'foret', 'file', 'tourbillon'] as Style[]) {
      const params = { ...defaults, style }
      const taps = tapsFor(params, 0)
      const trail = taps.filter((t) => t.a !== t.b)
      // « Lisser » parcourt chaque segment en entier : jointifs = traînée continue.
      for (let i = 1; i < trail.length; i++) expect(trail[i].a).toEqual(trail[i - 1].b)
      expect(maxSegment(taps) * diag).toBeLessThan(40)
      // Entre deux copies, la parabole suit la vraie trajectoire à ~1 px près.
      const s = settingsFromParams(params, 0)
      const fine = trajectory(s, trail.length * 4)
      let err = 0
      trail.forEach((t, k) => {
        for (const q of [1, 3]) {
          const est = tapAt(t, q / 4)
          const ref = fine[k * 4 + q]
          err = Math.max(err, Math.hypot(est.x - ref.x, est.y - ref.y))
        }
      })
      expect(err * diag).toBeLessThan(1.5)
    }
  })
})

describe("profil d'exposition", () => {
  const profiles: Profile[] = ['uniforme', 'debut', 'fin', 'debutFin', 'trainee']

  it('les poids somment à 1', () => {
    for (const pr of profiles)
      for (const g of [0, 0.3, 1]) {
        const w = exposureWeights(pr, 20, g)
        expect(sum(w.trail) + w.start + w.end).toBeCloseTo(1)
        expect(w.trail.every((x) => x >= 0)).toBe(true)
      }
  })

  it('uniforme : poids égaux, sans copie nette', () => {
    const w = exposureWeights('uniforme', 10, 0.8)
    expect(w.trail.every((x) => Math.abs(x - 0.1) < 1e-12)).toBe(true)
    expect(w.start + w.end).toBe(0)
  })

  it('début / fin / les deux : part du fantôme aux extrémités', () => {
    expect(exposureWeights('debut', 10, 0.3).start).toBeCloseTo(0.3)
    expect(exposureWeights('debut', 10, 0.3).end).toBe(0)
    expect(exposureWeights('fin', 10, 0.3).end).toBeCloseTo(0.3)
    const both = exposureWeights('debutFin', 10, 0.4)
    expect(both.start).toBeCloseTo(0.2)
    expect(both.end).toBeCloseTo(0.2)
    expect(exposureWeights('debut', 10, 1).trail.every((x) => x === 0)).toBe(true)
  })

  it('traînée : décroissante, uniforme à 0 %', () => {
    const w = exposureWeights('trainee', 10, 0.5).trail
    for (let i = 1; i < w.length; i++) expect(w[i]).toBeLessThan(w[i - 1])
    expect(exposureWeights('trainee', 10, 0).trail[9]).toBeCloseTo(0.1)
  })
})

describe('échantillons', () => {
  const p = { ...still, drift: 10 }

  it('un segment par copie, plus les copies nettes', () => {
    expect(buildTaps(p, 40, 'uniforme', 0.5)).toHaveLength(40)
    expect(buildTaps(p, 40, 'debutFin', 0.5)).toHaveLength(42)
    const sharp = buildTaps(p, 40, 'debut', 1)
    expect(sharp).toHaveLength(1)
    expect(sharp[0].a).toEqual(sharp[0].b)
    expect(sum(buildTaps(p, 40, 'fin', 0.25).map((t) => t.w))).toBeCloseTo(1)
  })

  it('segments jointifs le long de la trajectoire, milieu exact', () => {
    const t = buildTaps(p, 8, 'uniforme', 0)
    for (let i = 1; i < t.length; i++) expect(t[i].a).toEqual(t[i - 1].b)
    expect(t[0].a.x).toBeCloseTo(0)
    expect(t[7].b.x).toBeCloseTo(0.1)
    expect(t[3].m.x).toBeCloseTo(0.1 * (3.5 / 8))
    // La parabole passe par les trois points.
    expect(tapAt(t[3], 0)).toEqual(t[3].a)
    expect(tapAt(t[3], 0.5).x).toBeCloseTo(t[3].m.x)
    expect(tapAt(t[3], 1).x).toBeCloseTo(t[3].b.x)
  })

  it('copies bornées à 256', () => {
    expect(buildTaps(p, 10000, 'uniforme', 0)).toHaveLength(256)
    expect(buildTaps(p, 0, 'uniforme', 0)).toHaveLength(1)
  })

  it('nombre effectif de copies', () => {
    expect(effectiveCount(buildTaps(p, 50, 'uniforme', 0))).toBeCloseTo(50)
    expect(effectiveCount(buildTaps(p, 50, 'debut', 1))).toBeCloseTo(1)
    expect(effectiveCount([])).toBe(1)
  })

  it('tranches de ≤ 32 échantillons, uniforms complets', () => {
    expect(passCount(0)).toBe(1)
    expect(passCount(32)).toBe(1)
    expect(passCount(33)).toBe(2)
    expect(passCount(258)).toBe(9)
    const taps = buildTaps(p, 70, 'debutFin', 0.2) // 72 échantillons
    const n = passCount(taps.length)
    let w = 0
    let count = 0
    for (let it = 0; it < n; it++) {
      const u = chunkUniforms(taps, it)
      expect(u.u_tapA).toHaveLength(TAPS_PER_PASS * 4)
      expect(u.u_tapM).toHaveLength(TAPS_PER_PASS * 4)
      expect(u.u_tapB).toHaveLength(TAPS_PER_PASS * 4)
      expect(u.u_tapW).toHaveLength(TAPS_PER_PASS)
      expect(u.u_tapCount).toBeLessThanOrEqual(TAPS_PER_PASS)
      count += u.u_tapCount
      w += sum(u.u_tapW)
    }
    expect(count).toBe(72)
    expect(w).toBeCloseTo(1)
    const last = chunkUniforms(taps, 2)
    expect(last.u_tapCount).toBe(8)
    expect(last.u_tapA.slice(0, 4)).toEqual([taps[64].a.x, taps[64].a.y, taps[64].a.theta, taps[64].a.logZoom])
  })
})

describe("paramètres de l'effet", () => {
  it('défauts : Forêt, fantôme net au début, 3 passes pleines', () => {
    const s = settingsFromParams(defaults, 0)
    expect(s.drift).toBe(PRESETS.foret.drift)
    expect(s.anchor).toBe('debut')
    const taps = tapsFor(defaults, 0)
    expect(taps[0].a).toEqual(taps[0].b) // copie nette au début
    expect(taps[0].w).toBeCloseTo(0.2)
    expect(taps).toHaveLength(96)
    expect(passCount(taps.length)).toBe(3)
  })

  it('le temps ne compte que si « Évolution » > 0', () => {
    expect(tapsFor(defaults, 3)).toEqual(tapsFor(defaults, 0))
    const evolving = { ...defaults, evolution: 1 }
    expect(tapsFor(evolving, 0.3)).not.toEqual(tapsFor(evolving, 0))
  })

  it('les anciennes clés en px ont disparu ; les clés sont des noms GLSL valides', () => {
    for (const k of ['longueur', 'rayon', 'tremble', 'trajectoire']) expect(def.params).not.toHaveProperty(k)
    for (const k of Object.keys(def.params)) expect(k).toMatch(/^[A-Za-z][A-Za-z0-9]*$/)
    expect(def.id).toBe('long-exposure')
  })

  it('un ancien projet (clés v1) se lit avec le geste Forêt', () => {
    const old = { ...defaults, trajectoire: 'melange', longueur: 260, rayon: 28, tremble: 18 }
    expect(settingsFromParams(old, 0).drift).toBe(PRESETS.foret.drift)
  })
})
