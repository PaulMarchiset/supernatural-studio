// Entrée d'un calque pour une analyse (bouton « Analyser » d'un effet comme
// Suivi) : quels calques la produisent (calques média compris), faut-il la
// rendre image par image (sinon la vidéo seule suffit), et une clé qui change quand cette entrée
// change (cache de l'analyse, « Entrée modifiée » dans le panneau).

import { isIdentityPlacement } from './canvas'
import { firstMedia, mediaLayers, type VideoLayer } from './media'
import type { Asset, Layer, Project } from './types'

/**
 * Calques dont le rendu forme l'entrée de `layerId` : ceux d'avant lui, et
 * pour un calque dans un groupe, le groupe réduit aux enfants d'avant lui.
 * null si le calque n'existe pas.
 */
export function layersBelow(layers: Layer[], layerId: string): Layer[] | null {
  for (let i = 0; i < layers.length; i++) {
    const l = layers[i]
    if (l.id === layerId) return layers.slice(0, i)
    if (l.kind === 'group') {
      const inner = layersBelow(l.children, layerId)
      if (inner) return [...layers.slice(0, i), { ...l, children: inner }]
    }
  }
  return null
}

/** Calque qui produit quelque chose (visible, et pour un groupe, au moins un enfant qui produit). */
const contributes = (l: Layer): boolean => l.visible && (l.kind !== 'group' || l.children.some(contributes))

/** Calque composé tel quel : opacité 1 fixe, fusion normale, sans masque ni progression. */
const plain = (l: Layer): boolean => l.visible && l.opacity === 1 && l.blend === 'normal' && !l.maskId && !l.fade

/**
 * Vidéo que ffmpeg peut lire directement pour l'analyse : seul contenu sous
 * le calque, premier média du projet (il fixe la taille), sans canevas fixe,
 * placement neutre, commençant au début du fichier, composé tel quel.
 */
function directVideo(project: Project, below: Layer[]): VideoLayer | null {
  if (project.canvas) return null
  const used = below.filter(contributes)
  const l = used.length === 1 ? used[0] : null
  if (!l || l.kind !== 'media' || l.media.kind !== 'video') return null
  if (!plain(l) || !isIdentityPlacement(l.placement) || l.media.start || firstMedia(project)?.id !== l.id) return null
  return l as VideoLayer
}

/**
 * L'entrée du calque est-elle autre chose qu'une vidéo telle quelle ? Photo,
 * plusieurs médias, canevas fixe, vidéo placée ou qui ne commence pas au
 * début du fichier, ou calque visible en dessous : il faut rendre chaque image.
 */
export function needsRenderedInput(project: Project, layerId: string): boolean {
  return !directVideo(project, layersBelow(project.layers, layerId) ?? [])
}

/** Fichier de référence de l'analyse : le premier média sous le calque (null s'il n'y en a pas). */
export function analysisSource(project: Project, layerId: string): string | null {
  return firstMedia(layersBelow(project.layers, layerId) ?? [])?.media.path ?? null
}

/** Masques et assets utilisés par ces calques (identifiants cités dans leurs réglages). */
function referenced(project: Project, layers: Layer[]) {
  const masks: Record<string, unknown> = {}
  const assets: Record<string, unknown> = {}
  const asset = (id: string) => {
    const a = project.assets[id]
    if (a && !(id in assets)) assets[id] = assetSummary(a)
  }
  const walk = (ls: Layer[]) => {
    for (const l of ls) {
      if (l.maskId && project.masks[l.maskId]) {
        const m = project.masks[l.maskId]
        masks[m.id] = m
        if (m.kind === 'raster') asset(m.assetId)
      }
      if (l.kind === 'group') walk(l.children)
      else if (l.kind === 'effect')
        JSON.stringify(l.params, (_k, v) => {
          if (typeof v === 'string' && project.assets[v]) asset(v)
          return v
        })
    }
  }
  walk(layers)
  return { masks, assets }
}

// Les assets sont immuables : leur contenu (plusieurs Mo) n'est haché qu'une fois.
const summaries = new WeakMap<Asset, object>()

/** Résumé d'un asset : taille, format et empreinte de tout son contenu. */
function assetSummary(a: Asset) {
  let s = summaries.get(a)
  if (!s) summaries.set(a, (s = { w: a.width, h: a.height, c: a.channels, f: a.format, n: a.data.length, hash: [hash32(a.data, 0x811c9dc5), hash32(a.data, 0x9e3779b9)] }))
  return s
}

/** Remplaçant de JSON.stringify : objets réécrits avec leurs clés triées. */
function sortedKeys(_k: string, v: unknown): unknown {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return v
  return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
}

/** FNV-1a 32 bits. */
function hash32(s: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/**
 * Projet à une seule source (migré d'un .pmx v1 / v2, ou ouvert depuis un
 * fichier) : le calque média du bas, composé tel quel, seul média. La clé est
 * alors calculée comme avant les calques média, pour que les analyses déjà
 * faites restent valides.
 */
function legacyKeyInput(project: Project, below: Layer[]) {
  const media = mediaLayers(project)
  const l = media.length === 1 ? media[0] : null
  if (!l || project.layers[0] !== l || below[0] !== l || !plain(l)) return null
  const s = l.media
  const c = project.canvas
  const rest = below.slice(1)
  return {
    v: 1,
    source: s.kind === 'image' ? { path: s.path, develop: s.develop } : { path: s.path, start: s.start ?? 0 },
    canvas: c
      ? { width: c.width, height: c.height, background: c.background, preset: c.preset, ...(c.dpi ? { dpi: c.dpi } : {}), placement: l.placement }
      : null,
    timeline: project.timeline,
    below: rest,
    ...referenced(project, rest),
  }
}

/**
 * Clé de l'entrée de `layerId` : canevas, timeline, calques en dessous (les
 * calques média avec leur fichier, développement, début et placement) avec
 * leurs images-clés, masques et assets qu'ils utilisent. La date du fichier
 * de référence (analysisSource) est ajoutée côté Rust.
 */
export function analysisInputKey(project: Project, layerId: string): string {
  const below = layersBelow(project.layers, layerId) ?? []
  const legacy = legacyKeyInput(project, below)
  // Clés triées : l'ordre des champs d'un calque change entre sa création et sa relecture (.pmx).
  const json = legacy
    ? JSON.stringify(legacy)
    : JSON.stringify({ v: 2, canvas: project.canvas, timeline: project.timeline, below, ...referenced(project, below) }, sortedKeys)
  const hex = (n: number) => n.toString(16).padStart(8, '0')
  return `${hex(hash32(json, 0x811c9dc5))}${hex(hash32(json, 0x9e3779b9))}-${json.length.toString(36)}`
}
