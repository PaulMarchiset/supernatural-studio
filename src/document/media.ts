// Calques média : photos, RAW et vidéos empilés dans la pile de calques.
// Création, remplacement, découpe des vidéos, développement, et la timeline
// qui suit la vidéo principale (la première dans l'ordre de rendu).

import { uid } from '../lib/util'
import { defaultPlacement } from './canvas'
import { addLayerNear, findLayer, flattenLayers, updateLayer } from './ops'
import type { DevelopParams, Layer, MediaLayer, MediaPlacement, MediaSource, Project, VideoInfo } from './types'

export type VideoLayer = MediaLayer & { media: Extract<MediaSource, { kind: 'video' }> }

/** Nom du fichier sans dossier ni extension. */
export const mediaBaseName = (path: string): string => (path.split(/[\\/]/).pop() ?? path).replace(/\.[^.]+$/, '')

/** Nom du fichier sans dossier. */
export const mediaFileName = (path: string): string => path.split(/[\\/]/).pop() ?? path

const layersOf = (p: Project | Layer[]) => (Array.isArray(p) ? p : p.layers)

/** Calques média dans l'ordre de rendu (du bas de la pile vers le haut, groupes compris). */
export function mediaLayers(p: Project | Layer[]): MediaLayer[] {
  return flattenLayers(layersOf(p)).filter((l): l is MediaLayer => l.kind === 'media')
}

/** Premier calque média : sans canevas fixe, le projet prend sa taille. */
export function firstMedia(p: Project | Layer[]): MediaLayer | undefined {
  return mediaLayers(p)[0]
}

/** Vidéo principale (la première dans l'ordre de rendu) : timeline, son de l'export. */
export function mainVideo(p: Project | Layer[]): VideoLayer | undefined {
  return mediaLayers(p).find((l): l is VideoLayer => l.media.kind === 'video')
}

export function hasMedia(p: Project | Layer[]): boolean {
  return mediaLayers(p).length > 0
}

export function hasVideo(p: Project | Layer[]): boolean {
  return mainVideo(p) !== undefined
}

export function findMediaLayer(p: Project, id: string | null | undefined): MediaLayer | undefined {
  const l = id ? findLayer(p.layers, id) : undefined
  return l?.kind === 'media' ? l : undefined
}

/** Début de la vidéo dans son fichier (s), 0 pour une photo. */
export function videoStart(l: MediaLayer | undefined): number {
  return l?.media.kind === 'video' ? (l.media.start ?? 0) : 0
}

/** Type affiché d'un calque média. */
export function mediaKindLabel(l: MediaLayer): string {
  return l.media.kind === 'video' ? 'Vidéo' : l.media.raw ? 'RAW' : 'Image'
}

export function createMediaLayer(media: MediaSource, fit: MediaPlacement['fit'] = 'fill', name?: string): MediaLayer {
  return {
    kind: 'media',
    id: uid('media'),
    name: name ?? mediaBaseName(media.path),
    visible: true,
    opacity: 1,
    blend: 'normal',
    maskId: null,
    maskInvert: false,
    media,
    placement: defaultPlacement(fit),
  }
}

/**
 * La vidéo devient la vidéo principale : la timeline prend sa cadence et sa
 * durée. Durée fixe : la vidéo est coupée (jamais allongée au-delà de sa fin).
 */
function adoptVideo(p: Project, info: VideoInfo): Project {
  const { duration, fps } = info
  const timeline = p.timeline.fixed
    ? { ...p.timeline, duration: Math.min(p.timeline.duration, duration), fps }
    : { ...p.timeline, duration, fps }
  return { ...p, timeline }
}

/**
 * Ajoute un calque média près du calque actif (dans le groupe sélectionné,
 * sinon juste au-dessus, sinon en haut de la pile). La première vidéo du
 * projet impose sa cadence et sa durée à la timeline.
 */
export function addMediaLayer(p: Project, media: MediaSource, activeId: string | null): { project: Project; layerId: string } {
  const layer = createMediaLayer(media, p.canvas?.fit ?? 'fill')
  let project = addLayerNear(p, layer, activeId)
  if (media.kind === 'video' && !hasVideo(p)) project = adoptVideo(project, media.info)
  return { project, layerId: layer.id }
}

/**
 * Remplace le fichier d'un calque média. Le placement repart centré à
 * l'échelle de base (remplir / ajuster conservé), la vidéo à son début ; le
 * nom suit le fichier s'il n'a pas été renommé. Vidéo principale : la
 * timeline suit la nouvelle vidéo.
 */
export function replaceMedia(p: Project, id: string, media: MediaSource): Project {
  const old = findMediaLayer(p, id)
  if (!old) return p
  const next: MediaSource = media.kind === 'video' ? { kind: 'video', path: media.path, info: media.info } : media
  const name = old.name === mediaBaseName(old.media.path) ? mediaBaseName(media.path) : old.name
  const project = updateLayer(p, id, (l) => ({ ...(l as MediaLayer), name, media: next, placement: defaultPlacement(old.placement.fit) }))
  return media.kind === 'video' && mainVideo(project)?.id === id ? adoptVideo(project, media.info) : project
}

/** Durée de la timeline : au plus ce qui reste de la vidéo principale après son début. */
export function setDuration(p: Project, seconds: number): Project {
  const main = mainVideo(p)
  const max = main ? main.media.info.duration - videoStart(main) : Infinity
  const duration = Math.max(0.1, Math.min(max, Number.isFinite(seconds) ? seconds : p.timeline.duration))
  return { ...p, timeline: { ...p.timeline, duration } }
}

/** Durée minimale d'un passage de vidéo (s). */
const MIN_CLIP = 0.1

/**
 * Début d'une vidéo dans son fichier. Vidéo principale sans durée fixe : la
 * fin reste en place et la durée suit, comme un point d'entrée de montage.
 * Durée fixe : le passage glisse sans changer de durée (jusqu'à toucher la
 * fin du fichier). Autres vidéos : le passage glisse ; après la fin du
 * fichier, la dernière image reste affichée.
 */
export function setVideoStart(p: Project, id: string, seconds: number): Project {
  const l = findMediaLayer(p, id)
  if (!l || l.media.kind !== 'video') return p
  const length = l.media.info.duration
  const s = Number.isFinite(seconds) ? seconds : 0
  const main = mainVideo(p)?.id === id
  const write = (start: number, project = p) =>
    updateLayer(project, id, (x) => (x.kind === 'media' && x.media.kind === 'video' ? { ...x, media: { ...x.media, start } } : x))
  if (!main) return write(Math.max(0, Math.min(Math.max(0, length - MIN_CLIP), s)))
  if (p.timeline.fixed) return write(Math.max(0, Math.min(Math.max(0, length - p.timeline.duration), s)))
  const end = Math.min(length, videoStart(l) + p.timeline.duration)
  const start = Math.max(0, Math.min(end - MIN_CLIP, s))
  return write(start, { ...p, timeline: { ...p.timeline, duration: end - start } })
}

/** Développement d'une photo (appliqué au décodage, avant tout effet). */
export function setDevelop(p: Project, id: string, develop: Partial<DevelopParams>): Project {
  return updateLayer(p, id, (l) =>
    l.kind === 'media' && l.media.kind === 'image' ? { ...l, media: { ...l.media, develop: { ...l.media.develop, ...develop } } } : l,
  )
}

/**
 * Le calque peut-il bouger sur le canevas ? Toujours sur un canevas fixe ;
 * sans canevas, le premier média fixe la taille du projet et reste en place.
 */
export function canPlace(p: Project, l: MediaLayer): boolean {
  return !!p.canvas || firstMedia(p)?.id !== l.id
}

/** Calque média que place l'outil : le calque média actif, sinon le seul du projet (s'il peut bouger). */
export function placeTarget(p: Project, active: Layer | null | undefined): MediaLayer | undefined {
  const all = mediaLayers(p)
  const l = active?.kind === 'media' ? active : all.length === 1 ? all[0] : undefined
  return l && canPlace(p, l) ? l : undefined
}

/**
 * Taille pleine résolution du projet : le canevas fixe, sinon le premier
 * calque média (taille donnée par `sizeOf`, connue une fois le fichier lu).
 */
export function projectSize(p: Project, sizeOf: (l: MediaLayer) => [number, number] | null | undefined): [number, number] | null {
  if (p.canvas) return [p.canvas.width, p.canvas.height]
  const first = firstMedia(p)
  return (first && sizeOf(first)) || null
}
