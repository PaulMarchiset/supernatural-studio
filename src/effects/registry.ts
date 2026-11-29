// Registre des effets : découvre automatiquement src/effects/<id>/index.ts.
// Aucun fichier à modifier pour ajouter un effet.

import { defaultParams } from '../document/params'
import type { EffectDefinition } from './contract'

const modules = import.meta.glob<{ default: EffectDefinition }>('./*/index.ts', { eager: true })

function load(): Map<string, EffectDefinition> {
  const map = new Map<string, EffectDefinition>()
  for (const [path, mod] of Object.entries(modules)) {
    const folder = path.split('/')[1]
    const def = mod.default
    if (!def || typeof def !== 'object') {
      console.error(`[effets] ${path} n'exporte pas d'EffectDefinition par défaut`)
      continue
    }
    if (def.id !== folder) {
      console.error(`[effets] id "${def.id}" ≠ dossier "${folder}" — effet ignoré`)
      continue
    }
    if (def.devOnly && !import.meta.env.DEV) continue
    map.set(def.id, def)
  }
  return map
}

const effects = load()

export const effectRegistry = {
  get: (id: string): EffectDefinition | undefined => effects.get(id),
  list: (): EffectDefinition[] =>
    [...effects.values()].sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name)),
  defaults: (id: string) => {
    const e = effects.get(id)
    return e ? defaultParams(e.params) : {}
  },
}

export type EffectRegistry = typeof effectRegistry
export type { EffectDefinition } from './contract'
