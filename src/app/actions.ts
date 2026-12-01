// Actions de l'application (fichiers, projet, export) : orchestration entre
// la plateforme, le document, le média et le moteur.

import { analysisInputKey, analysisSource, needsRenderedInput } from '../document/analysis'
import { canvasLabel, presetById } from '../document/canvas'
import { addMediaLayer, findMediaLayer, firstMedia, mediaLayers, replaceMedia } from '../document/media'
import { packageLayout, relinkMedia, resolveMedia, siblingsIn, withRelativePaths } from '../document/relink'
import { parseProject, serializeProject } from '../document/serialize'
import { dirOf, fileNameOf } from '../lib/paths'
import type { DocumentStore } from '../document/store'
import type { SessionStore } from '../document/session'
import { emptyProject, type MediaSource } from '../document/types'
import type { RendererApi } from '../engine/api'
import type { AnalysisInfo } from '../effects/contract'
import type { MediaManager } from '../media/manager'
import { DEFAULT_DEVELOP, type Platform } from '../platform/types'
import type { PixelFrame } from '../lib/frame'
import { applyCreditMask, creditMask, type CreditMask } from './credit-overlay'
import type { AppActions, ExportKind, ExportOptions, ExportProgress } from '../ui/services'
import { addAudioClip, dbToGain, soundSources } from '../document/audio'
import type { AudioPlayer } from '../media/audio'

export const AUDIO_FILTERS = [{ name: 'Sons', extensions: ['mp3', 'wav', 'm4a', 'aac', 'flac', 'ogg', 'opus', 'aif', 'aiff'] }]
export const MEDIA_FILTERS = [
  {
    name: 'Images, RAW et vidéos',
    extensions: ['arw', 'dng', 'cr2', 'cr3', 'nef', 'raf', 'orf', 'rw2', 'jpg', 'jpeg', 'png', 'tif', 'tiff', 'mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi'],
  },
  { name: 'Tous les fichiers', extensions: ['*'] },
]
// Projets : extension .pmx (contenu JSON). Les anciens .cfx.json restent lisibles.
const PROJECT_SAVE_FILTERS = [{ name: 'Projet Supernatural Studio', extensions: ['pmx'] }]
const PACKAGE_FILTERS = [{ name: 'Paquet Supernatural Studio', extensions: ['pmp'] }]
export const PROJECT_OPEN_FILTERS = [{ name: 'Projet Supernatural Studio', extensions: ['pmx', 'pmp', 'pm', 'json'] }]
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
  audio: AudioPlayer
}): AppActions {
  const { platform, store, session, media, renderer, audio } = deps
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
  async function addAudio(path?: string) {
    try {
      const p = path ?? (await platform.pickOpenFile({ title: 'Ajouter un son', filters: AUDIO_FILTERS }))
      if (!p) return
      session.setStatus('Lecture du son…', 'busy')
      const d = await audio.load(p)
      if (d.duration <= 0) throw new Error('aucun son dans ce fichier')
      const at = Math.min(session.get().time, Math.max(0, store.get().timeline.duration - 0.1))
      let id = ''
      store.apply('Ajouter un son', (proj) => {
        const r = addAudioClip(proj, p, d.duration, at)
        id = r.id
        return r.project
      })
      session.update({ selectedSound: id, activeLayerId: null })
      session.setStatus(`Son ajouté : ${fileNameOf(p)}`)
    } catch (e) {
      fail('Son impossible à ajouter', e)
    }
  }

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
      // Un média introuvable remplacé à la main n'est plus introuvable.
      session.update({ missingMedia: session.get().missingMedia.filter((m) => m.layerId !== target.id) })
      session.update({ activeLayerId: target.id })
    } catch (e) {
      fail('Remplacement impossible', e)
    }
  }

  async function openProject(path?: string) {
    try {
      const p = path ?? (await platform.pickOpenFile({ title: 'Ouvrir un projet', filters: PROJECT_OPEN_FILTERS }))
      if (!p) return
      let pmx = p
      // Paquet .pmp : décompressé dans un dossier à côté, puis son projet est ouvert.
      if (/\.pmp$/i.test(p)) {
        session.setStatus('Ouverture du paquet…', 'busy')
        pmx = await platform.packages.open(p)
      }
      // Médias déplacés : chemin relatif au projet, puis même nom dans son dossier.
      const r = await resolveMedia(parseProject(await platform.readText(pmx)), pmx, platform.files)
      store.replace(r.project)
      if (r.relinked) store.markUnsaved()
      projectPath = pmx
      session.update({ activeLayerId: null, time: 0, playing: false, missingMedia: r.missing, missingHidden: false })
      if (r.missing.length) session.setStatus(`${r.missing.length} média${r.missing.length > 1 ? 's' : ''} introuvable${r.missing.length > 1 ? 's' : ''}`, 'error')
      else if (r.relinked) session.setStatus('Projet ouvert · médias déplacés retrouvés : pensez à enregistrer')
      else session.setStatus(`Projet ouvert : ${pmx}`)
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
      // Chemins relatifs au .pmx en plus : retrouver les médias si le dossier est déplacé.
      await platform.writeText(p, serializeProject(withRelativePaths(store.get(), p)))
      projectPath = p
      store.markSaved()
      session.setStatus(`Projet enregistré : ${p}`)
    } catch (e) {
      fail('Enregistrement impossible', e)
    }
  }

  async function exportPackage() {
    try {
      const p = store.get()
      const layers = mediaLayers(p)
      const ok = await platform.files.exist(layers.map((l) => l.media.path))
      const lost = layers.filter((_, i) => !ok[i])
      if (lost.length) throw new Error(`médias introuvables : ${lost.map((l) => fileNameOf(l.media.path)).join(', ')}`)
      const base = projectPath ? baseName(projectPath) : p.name
      const near = projectPath ?? firstMedia(p)?.media.path
      const dest = await platform.pickSaveFile({
        title: 'Exporter le paquet',
        defaultPath: near ? besides(near, `${base}.pmp`) : `${base}.pmp`,
        filters: PACKAGE_FILTERS,
      })
      if (!dest) return
      const { project, files } = packageLayout(p)
      session.setStatus(`Paquet : ${files.length} média${files.length > 1 ? 's' : ''}…`, 'busy')
      await platform.packages.write(dest, serializeProject(project), files)
      session.setStatus(`Paquet créé : ${dest}`)
    } catch (e) {
      fail('Paquet impossible', e)
    }
  }

  async function relinkMissing(layerId: string) {
    const missing = session.get().missingMedia
    const m = missing.find((x) => x.layerId === layerId)
    if (!m) return
    try {
      const dot = m.name.lastIndexOf('.')
      const ext = dot > 0 ? m.name.slice(dot + 1) : ''
      const path = await platform.pickOpenFile({
        title: `Retrouver « ${m.name} »`,
        filters: [...(ext ? [{ name: m.name, extensions: [ext] }] : []), { name: 'Tous les fichiers', extensions: ['*'] }],
      })
      if (!path) return
      // Ceux du même dossier suivent (comme Premiere).
      const rest = missing.filter((x) => x.layerId !== layerId)
      const others = await siblingsIn(dirOf(path), rest, platform.files)
      store.apply('Relier les médias', (p) => others.reduce((q, o) => relinkMedia(q, o.layerId, o.path), relinkMedia(p, layerId, path)))
      const done = new Set([layerId, ...others.map((o) => o.layerId)])
      const left = missing.filter((x) => !done.has(x.layerId))
      session.update({ missingMedia: left })
      session.setStatus(left.length ? `${done.size} relié${done.size > 1 ? 's' : ''}, ${left.length} introuvable${left.length > 1 ? 's' : ''}` : 'Médias reliés : pensez à enregistrer')
    } catch (e) {
      fail('Relier impossible', e)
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
    const path = await platform.pickSaveFile({
      title: 'Exporter',
      defaultPath: besides(src.path, `${baseName(src.path)}_fx.${ext}`),
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }],
    })
    if (!path) return null
    // Crédits incrustés : masque du texte calculé à la première trame (taille connue).
    let mask: CreditMask | null | undefined
    const sign = (pixels: PixelFrame) => {
      if (!options.burn || !options.credit) return
      if (mask === undefined) mask = creditMask(options.credit, pixels.width, pixels.height, options.burn, options.burnFont)
      if (mask) applyCreditMask(pixels, mask)
    }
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
        sign(pixels)
        onProgress({ done: 2, total: 3, message: 'Écriture…' })
        await platform.exportImage(path, kind, pixels, { dpi: options.dpi, credit: options.credit })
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
        sign(pixels)
        if (encoder === null) {
          encoder = await platform.videoExport.begin({
            path,
            width: pixels.width,
            height: pixels.height,
            fps,
            codec: kind,
            credit: options.credit ?? null,
            sounds: soundSources(project).map((s) => ({
              path: s.path,
              offset: s.offset,
              at: s.at,
              length: s.length,
              gain: dbToGain(s.settings.volume),
              fadeIn: s.settings.fadeIn,
              fadeOut: s.settings.fadeOut,
            })),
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
    exportPackage,
    addAudio,
    soundPeaks: (path) => audio.load(path).then((d) => ({ peaks: d.peaks, duration: d.duration })),
    relinkMissing,
    dismissMissing: () => session.update({ missingHidden: true }),
    showMissing: () => session.update({ missingHidden: false }),
    projectPath: () => projectPath,
    restoreProject(contents, path) {
      store.replace(parseProject(contents))
      store.markUnsaved()
      projectPath = path
      session.update({ activeLayerId: null, time: 0, playing: false })
      session.setStatus('Projet récupéré : pensez à l’enregistrer')
    },
    exportMedia,
  }
}
