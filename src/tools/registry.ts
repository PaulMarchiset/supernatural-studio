// Registre des outils : découvre automatiquement src/tools/<id>/index.ts.

import { defaultParams } from '../document/params'
import type { ToolDefinition } from './contract'

// _kit/ : code partagé entre outils, pas un outil.
const modules = import.meta.glob<{ default: ToolDefinition }>(['./*/index.ts', '!./_kit/**'], { eager: true })

const tools = new Map<string, ToolDefinition>()
for (const [path, mod] of Object.entries(modules)) {
  const folder = path.split('/')[1]
  const def = mod.default
  if (!def || def.id !== folder) {
    console.error(`[outils] ${path} : id "${def?.id}" ≠ dossier "${folder}" — outil ignoré`)
    continue
  }
  if (def.devOnly && !import.meta.env.DEV) continue
  tools.set(def.id, def)
}

export const toolRegistry = {
  get: (id: string): ToolDefinition | undefined => tools.get(id),
  list: (): ToolDefinition[] => [...tools.values()].sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.name.localeCompare(b.name)),
  defaultOptions: (id: string) => {
    const t = tools.get(id)
    return t?.options ? defaultParams(t.options) : {}
  },
}

export type ToolRegistry = typeof toolRegistry
export type { ToolContext, ToolDefinition, ToolInstance, ToolPointerEvent, ToolWheelEvent } from './contract'
