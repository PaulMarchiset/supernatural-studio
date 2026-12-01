// Préréglages partagés par tous les onglets : chargés au lancement depuis les
// données de l'app (presets.json), réécrits à chaque changement.

import { parsePresets, presetFromLayer, serializePresets, type Preset } from '../document/presets'
import type { EffectLayer } from '../document/types'
import { Emitter } from '../lib/util'
import type { Platform } from '../platform/types'
import type { PresetsApi } from '../ui/services'

const FILE = 'presets'

export function createPresets(platform: Platform): PresetsApi {
  const emitter = new Emitter()
  let presets: Preset[] = []
  let version = 0
  const changed = () => {
    version++
    emitter.emit()
  }
  const persist = () =>
    platform.settings.write(FILE, serializePresets(presets)).catch((e) => platform.log('error', `préréglages : ${String(e)}`))

  void platform.settings
    .read(FILE)
    .then((text) => {
      presets = parsePresets(text)
      changed()
    })
    .catch((e) => platform.log('warn', `préréglages : ${String(e)}`))

  return {
    list: () => presets,
    version: () => version,
    subscribe: (fn) => emitter.subscribe(fn),
    save(layer: EffectLayer, name: string) {
      // Même nom pour le même effet : remplacé.
      const id = `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`
      const preset = presetFromLayer(layer, name, id)
      presets = [...presets.filter((p) => !(p.effectId === preset.effectId && p.name === preset.name)), preset]
      changed()
      void persist()
      return preset
    },
    remove(id: string) {
      presets = presets.filter((p) => p.id !== id)
      changed()
      void persist()
    },
  }
}
