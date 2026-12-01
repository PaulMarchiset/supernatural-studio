// Sérialisation JSON du projet (fichiers .pmx — du JSON).

import { uid } from '../lib/util'
import { normalizeCanvas, normalizePlacement } from './canvas'
import { mediaBaseName } from './media'
import { emptyProject, type Layer, type LayerBase, type MediaLayer, type MediaSource, type Project } from './types'
import { normalizeClip, normalizeSound } from './audio'

export const PROJECT_FORMAT = 'creative-fx/project'
// v2 : canevas à taille fixe (project.canvas). Les v1 s'ouvrent sans canevas.
// v3 : calques média ; l'unique source des v1 / v2 devient le calque du bas.
export const PROJECT_VERSION = 3

export interface ProjectFile {
  format: typeof PROJECT_FORMAT
  version: number
  savedAt: string
  project: Project
}

export function serializeProject(p: Project): string {
  const file: ProjectFile = { format: PROJECT_FORMAT, version: PROJECT_VERSION, savedAt: new Date().toISOString(), project: p }
  return JSON.stringify(file, null, 2)
}

const DEVELOP = { exposure: 0, temperature: 0, tint: 0 }

/** Fichier d'un calque média (ou ancienne `project.source`) ; null s'il est inutilisable. */
function normalizeMedia(raw: unknown): MediaSource | null {
  if (!raw || typeof raw !== 'object') return null
  const m = raw as Partial<MediaSource> & { kind?: string }
  if (typeof m.path !== 'string' || !m.path) return null
  const rel = typeof m.rel === 'string' && m.rel ? { rel: m.rel } : {}
  if (m.kind === 'video') {
    const v = m as Partial<Extract<MediaSource, { kind: 'video' }>>
    if (!v.info) return null
    return { kind: 'video', path: m.path, ...rel, info: v.info, ...(Number(v.start) > 0 ? { start: Number(v.start) } : {}) }
  }
  if (m.kind === 'image') {
    const i = m as Partial<Extract<MediaSource, { kind: 'image' }>>
    return { kind: 'image', path: m.path, ...rel, raw: i.raw === true, develop: { ...DEVELOP, ...i.develop } }
  }
  return null
}

function normalizeLayer(l: Partial<Layer> & { kind?: string }): Layer | null {
  const base: LayerBase = {
    id: String(l.id),
    name: String(l.name ?? 'Calque'),
    visible: l.visible !== false,
    opacity: l.opacity ?? 1,
    blend: l.blend ?? 'normal',
    maskId: l.maskId ?? null,
    maskInvert: l.maskInvert === true,
    ...(l.fade ? { fade: l.fade } : {}),
  }
  if (l.kind === 'group') {
    const g = l as Partial<Extract<Layer, { kind: 'group' }>>
    return { ...base, kind: 'group', collapsed: g.collapsed === true, ...(g.isolate === true ? { isolate: true } : {}), children: (g.children ?? []).map(normalizeLayer).filter((x) => x !== null) }
  }
  if (l.kind === 'media') {
    const m = l as Partial<MediaLayer>
    const media = normalizeMedia(m.media)
    return media ? { ...base, kind: 'media', media, placement: normalizePlacement(m.placement) } : null
  }
  const e = l as Partial<Extract<Layer, { kind: 'effect' }>>
  return { ...base, kind: 'effect', effectId: String(e.effectId), params: e.params ?? {} }
}

/** Lit un fichier projet ; complète les champs manquants, migre les anciennes versions. */
export function parseProject(text: string): Project {
  const raw = JSON.parse(text) as Partial<ProjectFile>
  if (raw.format !== PROJECT_FORMAT) throw new Error("Ce fichier n'est pas un projet Supernatural Studio.")
  if ((raw.version ?? 0) > PROJECT_VERSION)
    throw new Error(`Projet créé par une version plus récente (v${raw.version}).`)
  const p = (raw.project ?? emptyProject()) as Partial<Project> & { source?: unknown; canvas?: { placement?: unknown } | null }
  const def = emptyProject()
  const layers = (p.layers ?? []).map(normalizeLayer).filter((x) => x !== null)
  // v1 / v2 : une seule source, placée sur le canevas (canvas.placement) → calque média du bas.
  const legacy = (raw.version ?? 0) < 3 ? normalizeMedia(p.source) : null
  if (legacy) {
    const layer: MediaLayer = {
      kind: 'media',
      id: uid('media'),
      name: mediaBaseName(legacy.path),
      visible: true,
      opacity: 1,
      blend: 'normal',
      maskId: null,
      maskInvert: false,
      media: legacy,
      placement: normalizePlacement(p.canvas?.placement),
    }
    layers.unshift(layer)
  }
  return {
    name: p.name ?? def.name,
    canvas: normalizeCanvas(p.canvas),
    layers,
    masks: p.masks ?? {},
    assets: p.assets ?? {},
    timeline: { ...def.timeline, ...p.timeline },
    ...(Array.isArray(p.audio) && p.audio.length ? { audio: p.audio.map(normalizeClip).filter((c) => c !== null) } : {}),
    ...(p.videoSound ? { videoSound: normalizeSound(p.videoSound) } : {}),
  }
}
