// Préréglages d'effets : les réglages d'un calque d'effet (animations
// comprises), nommés, pour les réappliquer à un autre calque ou en ajoutant
// l'effet. Enregistrés dans les données de l'app (presets.json). Pur.

import type { ParamSlot } from './types'
import { updateLayer } from './ops'
import type { EffectLayer, Project } from './types'

export interface Preset {
  id: string
  name: string
  effectId: string
  params: Record<string, ParamSlot>
  createdAt: number
}

interface PresetFile {
  v: 1
  presets: Preset[]
}

const isPreset = (x: unknown): x is Preset => {
  const p = x as Partial<Preset> | null
  return !!p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.effectId === 'string' && !!p.params && typeof p.params === 'object'
}

/** Relit le fichier des préréglages (vide s'il est absent ou illisible). */
export function parsePresets(text: string | null): Preset[] {
  if (!text) return []
  try {
    const f = JSON.parse(text) as Partial<PresetFile>
    return Array.isArray(f.presets) ? f.presets.filter(isPreset) : []
  } catch {
    return []
  }
}

export function serializePresets(presets: Preset[]): string {
  const f: PresetFile = { v: 1, presets }
  return JSON.stringify(f, null, 2)
}

/** Préréglage tiré d'un calque d'effet (copie profonde de ses réglages). */
export function presetFromLayer(layer: EffectLayer, name: string, id: string, now = Date.now()): Preset {
  return { id, name: name.trim() || layer.name, effectId: layer.effectId, params: structuredClone(layer.params), createdAt: now }
}

/** Applique un préréglage à un calque du même effet (ses réglages sont remplacés). */
export function applyPreset(p: Project, layerId: string, preset: Preset): Project {
  return updateLayer(p, layerId, (l) => (l.kind === 'effect' && l.effectId === preset.effectId ? { ...l, params: structuredClone(preset.params) } : l))
}

/** Préréglages d'un effet, par nom. */
export function presetsFor(presets: Preset[], effectId: string): Preset[] {
  return presets.filter((p) => p.effectId === effectId).sort((a, b) => a.name.localeCompare(b.name, 'fr'))
}
