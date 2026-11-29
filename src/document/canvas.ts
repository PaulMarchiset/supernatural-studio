// Canevas à taille fixe et placement des calques média : préréglages, conversions
// cm ⇄ px, géométrie (remplir / ajuster, position, échelle, rotation) et
// opérations pures. Partagé par le moteur (composition), les outils
// (poignées) et l'UI (panneau Source, fenêtre de format).

import { valueAt, writeSlot } from './animation'
import { updateLayer } from './ops'
import type { Animated, Canvas, MediaLayer, MediaPlacement, ParamSlot, Project } from './types'

export interface CanvasPreset {
  id: string
  label: string
  width: number
  height: number
}

/** Formats des réseaux sociaux. Le format libre a l'identifiant 'custom'. */
export const CANVAS_PRESETS: CanvasPreset[] = [
  { id: 'square', label: 'Carré', width: 1080, height: 1080 },
  { id: 'portrait', label: 'Portrait 4:5', width: 1080, height: 1350 },
  { id: 'story', label: 'Story / Reel / TikTok', width: 1080, height: 1920 },
  { id: 'landscape', label: 'Paysage / YouTube', width: 1920, height: 1080 },
]

/** Côté maximal d'un canevas (taille de texture courante des GPU). */
export const MAX_CANVAS_SIZE = 16384

export const DEFAULT_BACKGROUND = '#000000'

export type PlacementKey = 'x' | 'y' | 'scale' | 'rotation'

export interface ResolvedPlacement {
  fit: 'fill' | 'fit'
  x: number
  y: number
  scale: number
  rotation: number
}

// --- unités -----------------------------------------------------------------

export function cmToPx(cm: number, dpi: number): number {
  return Math.round((cm / 2.54) * dpi)
}

export function pxToCm(px: number, dpi: number): number {
  return (px / dpi) * 2.54
}

export function clampCanvasSize(v: number): number {
  return Math.max(1, Math.min(MAX_CANVAS_SIZE, Math.round(Number.isFinite(v) ? v : 1)))
}

// --- création ---------------------------------------------------------------

export function defaultPlacement(fit: MediaPlacement['fit'] = 'fill'): MediaPlacement {
  return { fit, x: 0, y: 0, scale: 1, rotation: 0 }
}

export function createCanvas(opts: {
  width: number
  height: number
  preset?: string
  background?: string
  fit?: MediaPlacement['fit']
  dpi?: number
}): Canvas {
  return {
    width: clampCanvasSize(opts.width),
    height: clampCanvasSize(opts.height),
    background: opts.background ?? DEFAULT_BACKGROUND,
    preset: opts.preset ?? 'custom',
    ...(opts.dpi ? { dpi: opts.dpi } : {}),
    fit: opts.fit ?? 'fill',
  }
}

export function presetById(id: string): CanvasPreset | undefined {
  return CANVAS_PRESETS.find((p) => p.id === id)
}

// --- géométrie --------------------------------------------------------------

const num = (slot: number | Animated<number>, time: number, fallback: number) => {
  const v = Number(valueAt(slot as ParamSlot, time))
  return Number.isFinite(v) ? v : fallback
}

/** Valeurs du placement au temps donné. */
export function resolvePlacement(p: MediaPlacement, time: number): ResolvedPlacement {
  return {
    fit: p.fit,
    x: num(p.x, time, 0),
    y: num(p.y, time, 0),
    scale: Math.max(1e-4, num(p.scale, time, 1)),
    rotation: num(p.rotation, time, 0),
  }
}

/** Échelle (px canevas par px média) avant le multiplicateur : remplir couvre, ajuster contient. */
export function baseScale(fit: MediaPlacement['fit'], mediaW: number, mediaH: number, canvasW: number, canvasH: number): number {
  if (mediaW <= 0 || mediaH <= 0) return 1
  const sx = canvasW / mediaW
  const sy = canvasH / mediaH
  return fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy)
}

/** Transformation affine : x' = a·x + c·y + e, y' = b·x + d·y + f. */
export interface Affine {
  a: number
  b: number
  c: number
  d: number
  e: number
  f: number
}

export function applyAffine(m: Affine, x: number, y: number): [number, number] {
  return [m.a * x + m.c * y + m.e, m.b * x + m.d * y + m.f]
}

export function invertAffine(m: Affine): Affine {
  const det = m.a * m.d - m.b * m.c
  if (!det) return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }
  const a = m.d / det
  const b = -m.b / det
  const c = -m.c / det
  const d = m.a / det
  return { a, b, c, d, e: -(a * m.e + c * m.f), f: -(b * m.e + d * m.f) }
}

/**
 * Pixels du média (0..mediaW, 0..mediaH, y vers le bas) → pixels du canevas.
 * Centre du média = centre du canevas + (x, y) ; rotation dans le sens horaire.
 */
export function placementMatrix(canvasW: number, canvasH: number, mediaW: number, mediaH: number, pl: ResolvedPlacement): Affine {
  const s = baseScale(pl.fit, mediaW, mediaH, canvasW, canvasH) * pl.scale
  const r = (pl.rotation * Math.PI) / 180
  const cos = Math.cos(r)
  const sin = Math.sin(r)
  const a = s * cos
  const b = s * sin
  const c = -s * sin
  const d = s * cos
  const cx = canvasW / 2 + pl.x
  const cy = canvasH / 2 + pl.y
  return { a, b, c, d, e: cx - (a * mediaW) / 2 - (c * mediaH) / 2, f: cy - (b * mediaW) / 2 - (d * mediaH) / 2 }
}

/** Coins du média dans le canevas : haut-gauche, haut-droit, bas-droit, bas-gauche. */
export function mediaCorners(canvasW: number, canvasH: number, mediaW: number, mediaH: number, pl: ResolvedPlacement): [number, number][] {
  const m = placementMatrix(canvasW, canvasH, mediaW, mediaH, pl)
  return [
    applyAffine(m, 0, 0),
    applyAffine(m, mediaW, 0),
    applyAffine(m, mediaW, mediaH),
    applyAffine(m, 0, mediaH),
  ]
}

/** Taille de rendu : le côté long plafonné à `max` (aperçu) ; sans `max`, pleine taille (export). */
export function renderSize(width: number, height: number, max?: number): [number, number] {
  const k = max && Math.max(width, height) > max ? max / Math.max(width, height) : 1
  return [Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))]
}

export function canvasLabel(c: Pick<Canvas, 'width' | 'height'>): string {
  return `${c.width} × ${c.height}`
}

// --- lecture d'un fichier (migration) -----------------------------------------

const isSlot = (v: unknown): v is number | Animated<number> =>
  (typeof v === 'number' && Number.isFinite(v)) ||
  (typeof v === 'object' && v !== null && Array.isArray((v as Animated).keyframes))

/** Placement lu dans un fichier : champs invalides remplacés par les valeurs par défaut. */
export function normalizePlacement(raw: unknown): MediaPlacement {
  const pl = (raw && typeof raw === 'object' ? raw : {}) as Partial<MediaPlacement>
  const def = defaultPlacement()
  return {
    fit: pl.fit === 'fit' ? 'fit' : 'fill',
    x: isSlot(pl.x) ? pl.x : def.x,
    y: isSlot(pl.y) ? pl.y : def.y,
    scale: isSlot(pl.scale) ? pl.scale : def.scale,
    rotation: isSlot(pl.rotation) ? pl.rotation : def.rotation,
  }
}

/**
 * Canevas lu dans un fichier : null s'il est absent (anciens projets), champs
 * manquants complétés. Un canevas v2 portait le placement de l'unique média
 * (`placement`) : son remplir / ajuster devient `fit` (le placement lui-même
 * passe au calque média, cf. serialize.ts).
 */
export function normalizeCanvas(raw: unknown): Canvas | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Partial<Canvas> & { placement?: unknown }
  const w = Number(c.width)
  const h = Number(c.height)
  if (!(w > 0) || !(h > 0)) return null
  const fit = c.fit === 'fit' || c.fit === 'fill' ? c.fit : normalizePlacement(c.placement).fit
  return {
    width: clampCanvasSize(w),
    height: clampCanvasSize(h),
    background: typeof c.background === 'string' && /^#[0-9a-f]{6}$/i.test(c.background) ? c.background : DEFAULT_BACKGROUND,
    preset: typeof c.preset === 'string' ? c.preset : 'custom',
    ...(Number(c.dpi) > 0 ? { dpi: Number(c.dpi) } : {}),
    fit,
  }
}

// --- opérations ---------------------------------------------------------------

/** Pose (ou retire, avec null) le canevas. */
export function setCanvas(p: Project, canvas: Canvas | null): Project {
  return { ...p, canvas }
}

/** Change la taille / le fond / le dpi / le mode par défaut (les calques gardent leur placement). */
export function setCanvasProps(p: Project, props: Partial<Pick<Canvas, 'width' | 'height' | 'background' | 'preset' | 'dpi' | 'fit'>>): Project {
  if (!p.canvas) return p
  return { ...p, canvas: { ...p.canvas, ...props } }
}

/** Modifie le placement du calque média `id` (rien si ce n'est pas un calque média). */
function editPlacement(p: Project, id: string, fn: (pl: MediaPlacement) => MediaPlacement): Project {
  return updateLayer(p, id, (l) => {
    if (l.kind !== 'media') return l
    const placement = fn(l.placement)
    return placement === l.placement ? l : ({ ...l, placement } satisfies MediaLayer)
  })
}

export function setPlacementFit(p: Project, id: string, fit: MediaPlacement['fit']): Project {
  return editPlacement(p, id, (pl) => (pl.fit === fit ? pl : { ...pl, fit }))
}

/** Écrit des valeurs de placement (met à jour l'image-clé au temps courant si elles sont animées). */
export function setPlacement(p: Project, id: string, values: Partial<Record<PlacementKey, number>>, time: number): Project {
  return editPlacement(p, id, (old) => {
    const pl = { ...old }
    for (const [k, v] of Object.entries(values) as [PlacementKey, number][]) {
      if (Number.isFinite(v)) pl[k] = writeSlot(pl[k] as ParamSlot, time, v) as number | Animated<number>
    }
    return pl
  })
}

/** Remplace le slot brut (statique ou animé) d'une valeur de placement. */
export function setPlacementSlot(p: Project, id: string, key: PlacementKey, slot: number | Animated<number>): Project {
  return editPlacement(p, id, (pl) => ({ ...pl, [key]: slot }))
}

/** Remet position, échelle et rotation à zéro (garde remplir / ajuster). */
export function resetPlacement(p: Project, id: string): Project {
  return editPlacement(p, id, (pl) => defaultPlacement(pl.fit))
}

/**
 * Placement neutre, sans animation : sur un canevas de sa propre taille (projet
 * sans canevas fixe, premier média), le média le couvre exactement, en
 * remplir comme en ajuster.
 */
export function isIdentityPlacement(pl: MediaPlacement): boolean {
  return pl.x === 0 && pl.y === 0 && pl.scale === 1 && pl.rotation === 0
}
