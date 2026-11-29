// Point d'entrée de la plateforme. Une implémentation web viendra ici
// (détection : absence de window.__TAURI_INTERNALS__).

import { createTauriPlatform } from './tauri'
import type { Platform } from './types'

export * from './types'

export function createPlatform(): Platform {
  if (typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window) return createTauriPlatform()
  throw new Error("Supernatural Studio doit être lancé dans Tauri (npm run tauri dev). Version web : pas encore disponible.")
}
