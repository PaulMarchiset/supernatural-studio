// Fonctions pures du pinceau de fluidité (testables sans viewer).

import { valueAt } from '../../document/animation'
import { setParam } from '../../document/ops'
import type { Layer, Project } from '../../document/types'
import { parseStrokes, type Stroke, type StrokeMode, type StrokePoint } from './strokes'

export const EFFECT_ID = 'liquify'
export const MIN_SIZE = 4
export const MAX_SIZE = 4000

export const isLiquifyLayer = (layer: Layer | null): boolean => layer?.kind === 'effect' && layer.effectId === EFFECT_ID

/** Traits actuels d'un calque de fluidité (au temps donné si le paramètre était animé). */
export function layerStrokes(layer: Layer | null, time: number): Stroke[] {
  if (!layer || layer.kind !== 'effect') return []
  return parseStrokes(valueAt(layer.params.strokes ?? [], time))
}

/** Écrit les traits (base + trait en cours). */
export function writeStrokes(p: Project, layerId: string, strokes: Stroke[], time: number): Project {
  return setParam(p, layerId, 'strokes', strokes, time)
}

/** Arrondit un point pour garder le JSON compact (1e-5 ≈ 0,06 px sur 6000 px). */
export function makePoint(uv: [number, number], pressure: number): StrokePoint {
  const r = (v: number, k: number) => Math.round(v * k) / k
  return { x: r(uv[0], 1e5), y: r(uv[1], 1e5), pressure: r(Math.min(1, Math.max(0, pressure)), 100) }
}

/** Pression utilisée : celle du stylet si demandée, 1 sinon (souris, doigt). */
export function effectivePressure(pointerType: string, pressure: number, usePressure: boolean): number {
  if (!usePressure || pointerType !== 'pen') return 1
  return Number.isFinite(pressure) && pressure > 0 ? pressure : 1
}

/** Distance minimale (px image) entre deux points enregistrés. */
export const minPointDistance = (size: number) => Math.max(1, size * 0.04)

/** Taille suivante pour [ / ] ou Alt + molette (pas multiplicatif). */
export function stepSize(size: number, steps: number): number {
  return Math.round(Math.min(MAX_SIZE, Math.max(MIN_SIZE, size * Math.pow(1.12, steps))))
}

/** Les modes qui agissent sur place quand le pinceau est immobile. */
export const accumulates = (mode: StrokeMode) => mode !== 'push'
