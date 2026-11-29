// Actions de l'application (fichiers, projet, export) : orchestration entre
// la plateforme, le document, le média et le moteur.

import { analysisInputKey, analysisSource, needsRenderedInput } from '../document/analysis'
import { canvasLabel, presetById } from '../document/canvas'
import { addMediaLayer, findMediaLayer, firstMedia, mainVideo, mediaLayers, replaceMedia, videoStart } from '../document/media'
import { parseProject, serializeProject } from '../document/serialize'
import type { DocumentStore } from '../document/store'
import type { SessionStore } from '../document/session'
import { emptyProject, type MediaSource } from '../document/types'
import type { RendererApi } from '../engine/api'
import type { AnalysisInfo } from '../effects/contract'
import type { MediaManager } from '../media/manager'
import { DEFAULT_DEVELOP, type Platform } from '../platform/types'
import type { AppActions, ExportKind, ExportOptions, ExportProgress } from '../ui/services'

export const MEDIA_FILTERS = [
  {
    name: 'Images, RAW et vidéos',
    extensions: ['arw', 'dng', 'cr2', 'cr3', 'nef', 'raf', 'orf', 'rw2', 'jpg', 'jpeg', 'png', 'tif', 'tiff', 'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi'],
  },
  { name: 'Tous les fichiers', extensions: ['*'] },
]
// Projets : extension .pmx (contenu JSON). Les anciens .cfx.json restent lisibles.
const PROJECT_SAVE_FILTERS = [{ name: 'Projet Supernatural Studio', extensions: ['pmx'] }]
export const PROJECT_OPEN_FILTERS = [{ name: 'Projet Supernatural Studio', extensions: ['pmx', 'pm', 'json'] }]
/** Ouvrir : médias et projets dans la même fenêtre de choix. */
export const OPEN_FILTERS = [
  { name: 'Médias et projets', extensions: [...MEDIA_FILTERS[0].extensions, ...PROJECT_OPEN_FILTERS[0].extensions] },
  MEDIA_FILTERS[0],
  PROJECT_OPEN_FILTERS[0],
  { name: 'Tous les fichiers', extensions: ['*'] },
]

const baseName = (p: string) => p.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '')
const dirName = (p: string) => p.replace(/[\\/][^\\/]*$/, '')
/** Fichier `name` dans le dossier de `ref`, avec le séparateur de `ref` (\ sous Windows, / sur macOS). */
const besides = (ref: string, name: string) => `${dirName(ref)}${ref.includes('\\') ? '\\' : '/'}${name}`

export function createActions(deps: {
  platform: Platform
  store: DocumentStore
  session: SessionStore
  media: MediaManager
  renderer: RendererApi
}): AppActions {
  const { platform, store, session, media, renderer } = deps
  let projectPath: string | null = null

  const fail = (what: string, e: unknown) => {
    const msg = e instanceof Error ? e.message : String(e)
    session.setStatus(`${what} : ${msg}`, 'error')
    console.error(what, e)
  }

  /** Choisit (si besoin) et analyse un fichier média. */
  async function pickMedia(path: string | undefined, title: string): Promise<MediaSource | null> {
    const t0 = performance.now()
    const p = path ?? (await platform.pickOpenFile({ title, filters: MEDIA_FILTERS }))
    if (!p) return null
    const t1 = performance.now()
    const probe = await platform.probeMedia(p)
    platform.log(
      'info',
      `[chrono] ${path ? 'glisser-déposer' : `fenêtre de choix ${Math.round(t1 - t0)} ms`} · analyse ${Math.round(performance.now() - t1)} ms · ${probe.kind} · ${baseName(p)}`,
    )
    media.markOpenStart()
    return probe.kind === 'video'
      ? { kind: 'video', path: p, info: probe.info }
      : { kind: 'image', path: p, raw: probe.kind === 'raw', develop: { ...DEFAULT_DEVELOP } }
  }

  /**
   * Ouvrir / Placer : le premier média du projet (onglet vide, ou canevas vide).
   * Sans canevas, le projet prend sa taille et son nom.
   */
  async function openMedia(path?: string) {
    try {
      const source = await pickMedia(path, 'Ouvrir une image, un RAW ou une vidéo')
      if (!source) return
      const hadWork = store.get().layers.length > 0 || store.isDirty()
      let layerId = ''
      store.apply('Ouvrir un média', (proj) => {
        const r = addMediaLayer(proj, source, null)
        layerId = r.layerId
        return { ...r.project, name: proj.layers.length || proj.canvas ? proj.name : baseName(source.path) }
      })
      // Ouvrir une image dans un onglet vide ne crée rien à perdre.
      if (!hadWork) store.markSaved()
      session.update({ activeLayerId: layerId, time: 0, playing: false, view: { ...session.get().view, fit: true } })
    } catch (e) {
      fail('Ouverture impossible', e)
    }
  }

  /** « Ajouter un média » : nouveau calque média au-dessus du calque actif, sélectionné. */
  async function addMedia(path?: string) {
    try {
      const source = await pickMedia(path, 'Ajouter une image, un RAW ou une vidéo')
      if (!source) return
      let layerId = ''
      store.apply('Ajouter un média', (proj) => {
        const r = addMediaLayer(proj, source, session.get().activeLayerId)
        layerId = r.layerId
        return r.project
      })
      session.update({ activeLayerId: layerId })
    } catch (e) {
      fail('Ajout impossible', e)
    }
  }

  /** Calque média visé : celui donné, l'actif, ou le seul du projet. */
  const targetMedia = (layerId?: string) => {
    const p = store.get()
    const all = mediaLayers(p)
    return findMediaLayer(p, layerId ?? session.get().activeLayerId) ?? (all.length === 1 ? all[0] : undefined)
  }

  /** « Remplacer le média » du calque média actif (sans média : comme Ouvrir). */
  async function replaceMediaAction(layerId?: string, path?: string) {
    try {
      const target = targetMedia(layerId)
      if (!target) return openMedia(path)
      const source = await pickMedia(path, 'Remplacer le média')
      if (!source) return
      store.apply('Remplacer le média', (proj) => replaceMedia(proj, target.id, source))
      session.update({ activeLayerId: target.id })
    } catch (e) {
      fail('Remplacement impossible', e)
    }
  }

  async function openProject(path?: string) {
    try {
      const p = path ?? (await platform.pickOpenFile({ title: 'Ouvrir un projet', filters: PROJECT_OPEN_FILTERS }))
      if (!p) return
      const project = parseProject(await platform.readText(p))
      store.replace(project)
      projectPath = p
      session.update({ activeLayerId: null, time: 0, playing: false })
      session.setStatus(`Projet ouvert : ${p}`)
    } catch (e) {
      fail('Projet illisible', e)
    }
  }

  async function saveProject(saveAs = false) {
    try {
      let p = saveAs ? null : projectPath
      if (!p) {
        const src = firstMedia(store.get())?.media
        const def = src ? besides(src.path, `${baseName(src.path)}.pmx`) : `${store.get().name}.pmx`
        p = await platform.pickSaveFile({ title: 'Enregistrer le projet', defaultPath: def, filters: PROJECT_SAVE_FILTERS })
      }
      if (!p) return
      await platform.writeText(p, serializeProject(store.get()))
      projectPath = p
      store.markSaved()
      session.setStatus(`Projet enregistré : ${p}`)
    } catch (e) {
      fail('Enregistrement impossible', e)
    }
  }

  async function exportMedia(
    kind: ExportKind,
    options: ExportOptions,
    onProgress: (p: ExportProgress) => void,
    signal: AbortSignal,
  ): Promise<string | null> {
    const project = store.get()
    const src = firstMedia(project)?.media
    if (!src) throw new Error('Aucun média à exporter.')
    const still = kind === 'png' || kind === 'tiff'
    const ext = kind === 'png' ? 'png' : kind === 'tiff' ? 'tif' : kind === 'h264' ? 'mp4' : 'mov'
    // Son : celui de la vidéo principale (la première de la pile), depuis son début.
    const main = mainVideo(project)
    const path = await platform.pickSaveFile({
      title: 'Exporter',
      defaultPath: besides(src.path, `${baseName(src.path)}_fx.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (!path) return null
    const wasPlaying = session.get().playing
    if (wasPlaying) session.update({ playing: false })

    if (still) {
      const time = session.get().time
      const frame0 = Math.round(time * project.timeline.fps)
      onProgress({ done: 0, total: 3, message: 'Décodage pleine résolution…' })
      const reader = await media.openFullResReader(frame0)
      try {
        const frames = await reader.next()
        if (!frames) throw new Error('trame source indisponible')
        onProgress({ done: 1, total: 3, message: 'Rendu…' })
        const float = kind === 'tiff' && options.depth === 32
        const pixels = await renderer.renderFrame({ time, frames, encoding: float ? 'f32' : 'u16' })
        onProgress({ done: 2, total: 3, message: 'Écriture…' })
        await platform.exportImage(path, kind, pixels, { dpi: options.dpi })
        onProgress({ done: 3, total: 3, message: 'Terminé' })
      } finally {
        await reader.close()
      }
      session.setStatus(`Exporté : ${path}`)
      return path
    }

    const { fps, duration } = project.timeline
    const total = Math.max(1, Math.round(duration * fps))
    onProgress({ done: 0, total, message: 'Préparation…' })
    const reader = await media.openFullResReader(0)
    let encoder: number | null = null
    let done = 0
    try {
      const t0 = performance.now()
      for (let i = 0; i < total; i++) {
        if (signal.aborted) throw new DOMException('annulé', 'AbortError')
        const frames = await reader.next()
        if (!frames) break
        const pixels = await renderer.renderFrame({ time: i / fps, frames, encoding: kind === 'h264' ? 'u8' : 'u16' })
        if (encoder === null) {
          encoder = await platform.videoExport.begin({
            path,
            width: pixels.width,
            height: pixels.height,
            fps,
            codec: kind,
            audio: main?.media.info.hasAudio ? { path: main.media.path, start: videoStart(main), duration } : null,
          })
        }
        await platform.videoExport.frame(encoder, pixels)
        done = i + 1
        const eta = ((performance.now() - t0) / done) * (total - done)
        onProgress({ done, total, message: `${done} / ${total} — reste ~${Math.ceil(eta / 1000)} s` })
      }
      if (encoder === null) throw new Error('aucune trame rendue')
      onProgress({ done, total, message: 'Finalisation ffmpeg…' })
      await platform.videoExport.finish(encoder)
      session.setStatus(`Exporté : ${path} (${done} trames)`)
      return path
    } catch (e) {
      if (encoder !== null) await platform.videoExport.finish(encoder, true).catch(() => undefined)
      if (e instanceof DOMException && e.name === 'AbortError') {
        session.setStatus('Export annulé')
        return null
      }
      throw e
    } finally {
      await reader.close()
    }
  }

  /** Grand côté des images rendues pour une analyse (= grille de src-tauri/src/analysis.rs). */
  const ANALYSIS_MAX = 960

  async function analyzeLayer(
    layerId: string,
    kind: string,
    onProgress: (done: number, total: number) => void,
    signal: AbortSignal,
  ): Promise<AnalysisInfo> {
    const project = store.get()
    const src = analysisSource(project, layerId)
    if (!src) throw new Error('Aucun média sous ce calque.')
    // Vidéo telle quelle : ffmpeg la lit directement, sans passer par le rendu.
    if (!needsRenderedInput(project, layerId)) return { ...(await platform.analysis.run(kind, src, onProgress, signal)) }

    const input = analysisInputKey(project, layerId)
    const { fps, duration } = project.timeline
    const start = await platform.analysis.begin(kind, input, src, fps)
    if (start.cached) return { ...start.cached, input }
    const job = start.job
    if (job === null) throw new Error('analyse : tâche non ouverte')
    if (session.get().playing) session.update({ playing: false })
    const total = Math.max(1, Math.round(duration * fps))
    onProgress(0, total)
    let reader: Awaited<ReturnType<typeof media.openReader>> | null = null
    try {
      reader = await media.openReader(0, ANALYSIS_MAX)
      // Une image en vol côté Rust pendant que la suivante se rend.
      let sending: Promise<void> | null = null
      let sent = 0
      for (let i = 0; i < total; i++) {
        if (signal.aborted) throw new DOMException('annulé', 'AbortError')
        const frames = await reader.next()
        if (!frames) break
        const pixels = await renderer.renderFrame({ time: i / fps, frames, encoding: 'u8', maxSize: ANALYSIS_MAX, stopBefore: layerId })
        if (sending) {
          await sending
          onProgress(++sent, total)
        }
        sending = platform.analysis.frame(job, pixels)
      }
      if (sending) {
        await sending
        onProgress(++sent, total)
      }
      if (signal.aborted) throw new DOMException('annulé', 'AbortError')
      if (!sent) throw new Error('aucune image rendue')
      return { ...(await platform.analysis.finish(job)), input }
    } catch (e) {
      await platform.analysis.cancel(job).catch(() => undefined)
      throw e
    } finally {
      await reader?.close()
    }
  }

  return {
    analyzeLayer,
    openMedia,
    addMedia,
    replaceMedia: replaceMediaAction,
    newProject() {
      store.replace(emptyProject())
      projectPath = null
      session.update({ activeLayerId: null, time: 0, playing: false })
    },
    newCanvasProject(canvas, duration) {
      const preset = presetById(canvas.preset)
      const base = emptyProject()
      const timeline = duration ? { ...base.timeline, duration: Math.max(0.1, duration), fixed: true } : base.timeline
      store.replace({ ...base, name: preset ? preset.label : canvasLabel(canvas), canvas, timeline })
      projectPath = null
      session.update({ activeLayerId: null, time: 0, playing: false, view: { ...session.get().view, fit: true } })
    },
    placeMedia: () => openMedia(),
    openProject,
    saveProject,
    exportMedia,
  }
}
