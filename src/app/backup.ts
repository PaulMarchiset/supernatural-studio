// Copies de secours d'un onglet (dossier recovery des données de l'app) :
// le projet sérialisé, son nom et son .pmx d'origine. Pur.

export interface Backup {
  v: 1
  savedAt: number
  /** Nom du projet (affiché à la récupération). */
  name: string
  /** .pmx d'origine (null : jamais enregistré). */
  path: string | null
  /** Projet sérialisé (format .pmx). */
  project: string
}

/** Intervalle des copies de secours (ms). */
export const BACKUP_EVERY = 15_000

export function makeBackup(name: string, path: string | null, project: string, savedAt = Date.now()): string {
  const b: Backup = { v: 1, savedAt, name, path, project }
  return JSON.stringify(b)
}

/** Relit une copie ; null si elle est illisible ou d'un autre format. */
export function parseBackup(contents: string): Backup | null {
  try {
    const b = JSON.parse(contents) as Partial<Backup> | null
    if (!b || b.v !== 1 || typeof b.project !== 'string') return null
    return {
      v: 1,
      savedAt: Number(b.savedAt) || 0,
      name: typeof b.name === 'string' && b.name ? b.name : 'sans titre',
      path: typeof b.path === 'string' ? b.path : null,
      project: b.project,
    }
  } catch {
    return null
  }
}
