// Médias déplacés et paquets .pmp. Pur (l'accès aux fichiers est injecté).
//
// Les fichiers d'un projet : ceux des calques média et ceux des pistes son.
// À l'enregistrement, chacun garde aussi son chemin relatif au .pmx (`rel`).
// À l'ouverture, pour un fichier introuvable, on essaie dans l'ordre :
//   1. son chemin relatif au .pmx (dossier projet + médias déplacé d'un bloc) ;
//   2. un fichier du même nom dans le dossier du .pmx et ses sous-dossiers ;
// ceux qui manquent encore sont listés (fenêtre « Médias introuvables »).

import { dirOf, fileNameOf, isAbsolutePath, joinPath, relativePath } from '../lib/paths'
import { audioClips } from './audio'
import { mediaLayers } from './media'
import { updateLayer } from './ops'
import type { MediaSource, Project } from './types'

/** Fichier introuvable : calque média ou piste son (`layerId` = son id), nom et dernier chemin connu. */
export interface MissingMedia {
  layerId: string
  name: string
  path: string
}

export interface FileAccess {
  exist(paths: string[]): Promise<boolean[]>
  /** Premier fichier de chaque nom trouvé sous `roots` (sous-dossiers compris). */
  find(roots: string[], names: string[]): Promise<(string | null)[]>
}

/** Un fichier du projet : calque média ou piste son. */
interface FileRef {
  id: string
  path: string
  rel?: string
}

function fileRefs(p: Project): FileRef[] {
  return [
    ...mediaLayers(p).map((l) => ({ id: l.id, path: l.media.path, rel: l.media.rel })),
    ...audioClips(p).map((c) => ({ id: c.id, path: c.path, rel: c.rel })),
  ]
}

/** Change le chemin (et le chemin relatif : `null` l'efface) du fichier `id`. */
function setRef(p: Project, id: string, path: string, rel: string | null): Project {
  const apply = <T extends { path: string; rel?: string }>(x: T): T => {
    const { rel: _old, ...rest } = x
    return { ...rest, path, ...(rel ? { rel } : {}) } as T
  }
  if (audioClips(p).some((c) => c.id === id)) return { ...p, audio: audioClips(p).map((c) => (c.id === id ? apply(c) : c)) }
  return updateLayer(p, id, (l) => (l.kind === 'media' ? { ...l, media: apply(l.media) as MediaSource } : l))
}

/** Remplace le chemin du fichier d'un calque média ou d'une piste son (mêmes réglages). */
export function relinkMedia(p: Project, id: string, path: string): Project {
  return setRef(p, id, path, null)
}

/** Chemins relatifs au .pmx ajoutés à chaque fichier (à l'enregistrement). */
export function withRelativePaths(p: Project, projectPath: string): Project {
  const dir = dirOf(projectPath)
  let out = p
  for (const r of fileRefs(p)) {
    const rel = relativePath(dir, r.path)
    if (rel) out = setRef(out, r.id, r.path, rel)
  }
  return out
}

/**
 * Projet ouvert depuis `projectPath` : chemins relatifs résolus (paquet .pmp),
 * fichiers déplacés retrouvés. `relinked` : au moins un fichier a changé de
 * place (le projet est à réenregistrer).
 */
export async function resolveMedia(
  p: Project,
  projectPath: string,
  files: FileAccess,
): Promise<{ project: Project; relinked: boolean; missing: MissingMedia[] }> {
  const dir = dirOf(projectPath)
  let project = p
  // Chemins relatifs (paquet .pmp) : rattachés au dossier du projet, sans compter comme un déplacement.
  for (const r of fileRefs(project)) {
    if (!isAbsolutePath(r.path)) project = setRef(project, r.id, joinPath(dir, r.path), r.rel ?? null)
  }
  const refs = fileRefs(project)
  if (!refs.length) return { project, relinked: false, missing: [] }
  const ok = await files.exist(refs.map((r) => r.path))
  let lost = refs.filter((_, i) => !ok[i])
  if (!lost.length) return { project, relinked: false, missing: [] }
  let relinked = false

  // 1. Chemin relatif enregistré.
  const relCandidates = lost.map((r) => (r.rel ? joinPath(dir, r.rel) : null))
  const relOk = await files.exist(relCandidates.map((c) => c ?? ''))
  lost = lost.filter((r, i) => {
    const c = relCandidates[i]
    if (!c || !relOk[i]) return true
    project = relinkMedia(project, r.id, c)
    relinked = true
    return false
  })

  // 2. Même nom dans le dossier du projet (sous-dossiers compris).
  if (lost.length) {
    const found = await files.find([dir], lost.map((r) => fileNameOf(r.path)))
    lost = lost.filter((r, i) => {
      const f = found[i]
      if (!f) return true
      project = relinkMedia(project, r.id, f)
      relinked = true
      return false
    })
  }
  return { project, relinked, missing: lost.map((r) => ({ layerId: r.id, name: fileNameOf(r.path), path: r.path })) }
}

/**
 * Fichiers encore introuvables qui sont dans le dossier `dir` (où l'on vient
 * d'en retrouver un) : comme Premiere, un fichier relié relie les autres.
 */
export async function siblingsIn(dir: string, missing: MissingMedia[], files: FileAccess): Promise<{ layerId: string; path: string }[]> {
  const candidates = missing.map((m) => joinPath(dir, m.name))
  const ok = await files.exist(candidates)
  return missing.flatMap((m, i) => (ok[i] ? [{ layerId: m.layerId, path: candidates[i] }] : []))
}

/** Paquet .pmp : chaque fichier sous `media/<nom>` (noms rendus uniques), chemins du projet relatifs. */
export function packageLayout(p: Project): { project: Project; files: { src: string; name: string }[] } {
  const used = new Set<string>()
  const bySource = new Map<string, string>()
  const files: { src: string; name: string }[] = []
  let project = p
  for (const r of fileRefs(p)) {
    const src = r.path
    let name = bySource.get(src)
    if (!name) {
      const base = fileNameOf(src)
      const dot = base.lastIndexOf('.')
      const stem = dot > 0 ? base.slice(0, dot) : base
      const ext = dot > 0 ? base.slice(dot) : ''
      name = `media/${base}`
      for (let n = 2; used.has(name.toLowerCase()); n++) name = `media/${stem} (${n})${ext}`
      used.add(name.toLowerCase())
      bySource.set(src, name)
      files.push({ src, name })
    }
    project = setRef(project, r.id, name, name)
  }
  return { project, files }
}
