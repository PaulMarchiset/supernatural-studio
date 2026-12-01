// Son du projet. Pur.
//
// - Le son de la vidéo principale (celle du bas) : volume, fondus, muet
//   (\`project.videoSound\`), calé sur la timeline comme la vidéo.
// - Des pistes son ajoutées (\`project.audio\`) : un fichier (musique, voix…)
//   posé à un instant de la timeline, découpé (début dans le fichier,
//   longueur), avec volume, fondus et muet. Pour les vidéos des réseaux.
// L'aperçu les joue (media/audio.ts), l'export les mixe avec ffmpeg.

import { mainVideo, videoStart } from './media'
import type { Project } from './types'

export interface SoundSettings {
  /** Volume en dB (0 = tel quel). */
  volume: number
  /** Fondus d'entrée et de sortie (s). */
  fadeIn: number
  fadeOut: number
  muted: boolean
}

export interface AudioClip extends SoundSettings {
  id: string
  name: string
  path: string
  /** Chemin relatif au .pmx (écrit à l'enregistrement, cf. relink.ts). */
  rel?: string
  /** Durée du fichier (s). */
  duration: number
  /** Instant de la timeline où le son commence (s). */
  start: number
  /** Début dans le fichier (s). */
  in: number
  /** Longueur jouée (s) ; absente = jusqu'à la fin du fichier. */
  length?: number
}

export const DEFAULT_SOUND: SoundSettings = { volume: 0, fadeIn: 0, fadeOut: 0, muted: false }
export const MIN_DB = -60
export const MAX_DB = 12

const finite = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

export function normalizeSound(raw: unknown): SoundSettings {
  const s = (raw ?? {}) as Partial<SoundSettings>
  return {
    volume: Math.max(MIN_DB, Math.min(MAX_DB, finite(s.volume, 0))),
    fadeIn: Math.max(0, finite(s.fadeIn, 0)),
    fadeOut: Math.max(0, finite(s.fadeOut, 0)),
    muted: s.muted === true,
  }
}

export function normalizeClip(raw: unknown): AudioClip | null {
  const c = raw as Partial<AudioClip> | null
  if (!c || typeof c.path !== 'string' || !c.path || typeof c.id !== 'string') return null
  const duration = Math.max(0, finite(c.duration, 0))
  return {
    id: c.id,
    name: typeof c.name === 'string' ? c.name : c.path.split(/[\\/]/).pop()!,
    path: c.path,
    ...(typeof c.rel === 'string' && c.rel ? { rel: c.rel } : {}),
    duration,
    start: Math.max(0, finite(c.start, 0)),
    in: Math.max(0, Math.min(duration, finite(c.in, 0))),
    ...(typeof c.length === 'number' && c.length > 0 ? { length: c.length } : {}),
    ...normalizeSound(c),
  }
}

export const audioClips = (p: Project): AudioClip[] => p.audio ?? []
export const videoSound = (p: Project): SoundSettings => p.videoSound ?? DEFAULT_SOUND

/** Longueur jouée d'une piste (s). */
export function clipLength(c: AudioClip): number {
  return Math.max(0, Math.min(c.length ?? Infinity, c.duration - c.in))
}

export function clipEnd(c: AudioClip): number {
  return c.start + clipLength(c)
}

/** Gain linéaire d'un volume en dB. */
export function dbToGain(db: number): number {
  return db <= MIN_DB ? 0 : Math.pow(10, db / 20)
}

/** Gain (linéaire) à `local` secondes du début d'un son de longueur `length` : volume × fondus. */
export function gainAt(s: SoundSettings, length: number, local: number): number {
  if (s.muted || local < 0 || local > length) return 0
  let g = dbToGain(s.volume)
  if (s.fadeIn > 0 && local < s.fadeIn) g *= local / s.fadeIn
  if (s.fadeOut > 0 && local > length - s.fadeOut) g *= Math.max(0, (length - local) / s.fadeOut)
  return g
}

let counter = 0
const newId = () => `snd${Date.now().toString(36)}${(counter++).toString(36)}`

export function addAudioClip(p: Project, path: string, duration: number, start: number): { project: Project; id: string } {
  const id = newId()
  const clip: AudioClip = { id, name: path.split(/[\\/]/).pop()!, path, duration, start: Math.max(0, start), in: 0, ...DEFAULT_SOUND }
  return { project: { ...p, audio: [...audioClips(p), clip] }, id }
}

export function updateAudioClip(p: Project, id: string, patch: Partial<AudioClip>): Project {
  return { ...p, audio: audioClips(p).map((c) => (c.id === id ? (normalizeClip({ ...c, ...patch }) ?? c) : c)) }
}

export function removeAudioClip(p: Project, id: string): Project {
  return { ...p, audio: audioClips(p).filter((c) => c.id !== id) }
}

export function setVideoSound(p: Project, patch: Partial<SoundSettings>): Project {
  return { ...p, videoSound: normalizeSound({ ...videoSound(p), ...patch }) }
}

/** Un son à jouer ou à mixer : fichier, début dans le fichier, instant et durée sur la timeline. */
export interface SoundSource {
  key: string
  path: string
  /** Début dans le fichier (s). */
  offset: number
  /** Instant de la timeline (s). */
  at: number
  /** Durée (s), coupée à la fin de la timeline. */
  length: number
  settings: SoundSettings
}

/** Sons audibles du projet, coupés à la durée de la timeline (son de la vidéo principale en premier). */
export function soundSources(p: Project): SoundSource[] {
  const total = p.timeline.duration
  const out: SoundSource[] = []
  const main = mainVideo(p)
  const vs = videoSound(p)
  if (main && main.media.info.hasAudio && !vs.muted)
    out.push({ key: `video:${main.id}`, path: main.media.path, offset: videoStart(main), at: 0, length: total, settings: vs })
  for (const c of audioClips(p)) {
    if (c.muted || c.start >= total) continue
    const length = Math.min(clipLength(c), total - c.start)
    if (length > 0) out.push({ key: c.id, path: c.path, offset: c.in, at: c.start, length, settings: c })
  }
  return out
}
