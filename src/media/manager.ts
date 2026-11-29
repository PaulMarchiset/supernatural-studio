// Fournit au moteur la trame de chaque calque média : photo (aperçu JPEG
// embarqué puis développement linéaire, décodée une fois par fichier et
// réglages), vidéo (une session ffmpeg par calque, avec son début, décodage à
// la demande, lecture séquentielle), et lecteurs pleine résolution qui lisent
// toutes les vidéos en phase pour l'export et l'analyse.
// Aucune dépendance GL ; parle au système via Platform.

import type { DocumentStore } from '../document/store'
import type { SessionStore } from '../document/session'
import { mainVideo, mediaLayers, videoStart } from '../document/media'
import type { MediaLayer, MediaSource, Project } from '../document/types'
import type { SourceFrame } from '../lib/frame'
import { Emitter } from '../lib/util'
import type { Platform, VideoInfo } from '../platform/types'
import { planRead, startOffset, videoFrameIndex } from './timing'

/** Lecteur séquentiel (export, analyse) : trames de tous les calques média pour chaque trame du projet. */
export interface FrameReader {
  /** Trame suivante du projet, ou null à la fin de la vidéo principale. */
  next(): Promise<ReadonlyMap<string, SourceFrame> | null>
  close(): Promise<void>
}

/** File d'attente : sérialise les appels à une même session vidéo. */
class Queue {
  private tail: Promise<unknown> = Promise.resolve()
  run<T>(fn: () => Promise<T>): Promise<T> {
    const p = this.tail.then(fn, fn)
    this.tail = p.catch(() => undefined)
    return p
  }
}

interface VideoState {
  layerId: string
  path: string
  /** Session ffmpeg (-1 tant qu'elle s'ouvre). */
  id: number
  fps: number
  frameCount: number
  width: number
  height: number
  /** Début dans le fichier (s), cf. MediaSource.start. */
  start: number
  /** Prochaine trame que le décodeur va livrer (-1 = non positionné). */
  nextIndex: number
  /** Dernière trame livrée (index dans le fichier). */
  shownIndex: number
  queue: Queue
  /** Trame demandée la plus récente (les demandes intermédiaires sont abandonnées). */
  wanted: number | null
  busy: boolean
}

interface ImageState {
  path: string
  /** Fichier + développement voulus. */
  sig: string
  timer: number
}

type ImageMedia = Extract<MediaSource, { kind: 'image' }>

const imageSig = (m: ImageMedia) => `${m.path}|${JSON.stringify(m.develop)}`

export class MediaManager {
  private frames: ReadonlyMap<string, SourceFrame> = new Map()
  private emitter = new Emitter()
  private videos = new Map<string, VideoState>()
  private images = new Map<string, ImageState>()
  /** Photos décodées, partagées entre calques (clé : fichier + développement). */
  private decoded = new Map<string, SourceFrame>()
  private decoding = new Map<string, Promise<SourceFrame | null>>()
  private disposed = false
  readonly previewMax: number

  private platform: Platform
  private store: DocumentStore
  private session: SessionStore

  constructor(platform: Platform, store: DocumentStore, session: SessionStore) {
    this.platform = platform
    this.store = store
    this.session = session
    const dpr = window.devicePixelRatio || 1
    // Aperçu à la résolution de l'écran, plafonné pour l'iGPU.
    this.previewMax = Math.min(2560, Math.round(Math.max(screen.width, screen.height) * dpr))
    store.subscribe((p) => this.onProject(p))
    let lastTime = session.get().time
    session.subscribe((s) => {
      if (s.time !== lastTime && !s.playing) this.onTime(s.time)
      lastTime = s.time
    })
    this.onProject(store.get())
  }

  /** Trames courantes de l'aperçu, par calque média (nouvel objet à chaque changement). */
  getFrames = (): ReadonlyMap<string, SourceFrame> => this.frames
  subscribe = (fn: () => void): (() => void) => this.emitter.subscribe(fn)

  private setFrame(layerId: string, f: SourceFrame | null, emit = true) {
    if ((this.frames.get(layerId) ?? null) === f) return
    const next = new Map(this.frames)
    if (f) next.set(layerId, f)
    else next.delete(layerId)
    this.frames = next
    if (emit) this.emitter.emit()
  }

  private status(text: string | null, kind: 'info' | 'error' | 'busy' = 'info') {
    this.session.setStatus(text, kind)
  }

  private onProject(p: Project) {
    if (this.disposed) return
    const layers = mediaLayers(p)
    const live = new Set(layers.map((l) => l.id))
    for (const id of [...this.videos.keys()]) if (!live.has(id)) this.closeVideo(id)
    for (const id of [...this.images.keys()]) if (!live.has(id)) this.dropImage(id)
    for (const id of this.frames.keys()) if (!live.has(id)) this.setFrame(id, null)
    for (const l of layers) {
      if (l.media.kind === 'video') this.syncVideo(l, l.media)
      else this.syncImage(l.id, l.media)
    }
    this.gcDecoded()
  }

  // --- Photos -------------------------------------------------------------------

  private dropImage(id: string) {
    const st = this.images.get(id)
    if (st) clearTimeout(st.timer)
    this.images.delete(id)
  }

  private syncImage(id: string, m: ImageMedia) {
    this.closeVideo(id)
    const sig = imageSig(m)
    const st = this.images.get(id)
    if (st && st.path === m.path) {
      if (st.sig === sig) return
      // Développement modifié : l'image actuelle reste affichée pendant le calcul.
      st.sig = sig
      clearTimeout(st.timer)
      st.timer = window.setTimeout(() => void this.loadImage(id, m, false), 30)
      return
    }
    // Nouveau fichier.
    if (st) clearTimeout(st.timer)
    this.images.set(id, { path: m.path, sig, timer: 0 })
    if (st) this.setFrame(id, null)
    void this.loadImage(id, m, true)
  }

  private wants(id: string, sig: string) {
    return this.images.get(id)?.sig === sig
  }

  private async loadImage(id: string, m: ImageMedia, first: boolean) {
    const sig = imageSig(m)
    const cached = this.decoded.get(sig)
    if (cached) return this.setFrame(id, cached)
    if (first && m.raw) {
      // En parallèle du dématriçage : le JPEG embarqué s'affiche tout de suite.
      this.platform
        .imagePreview(m.path, this.previewMax)
        .then((prev) => {
          if (prev && this.wants(id, sig) && !this.decoded.has(sig) && !this.frames.has(id)) {
            // Taille réelle inconnue avant décodage : celle de l'aperçu suffit pour la vue.
            this.setFrame(id, { key: `img:${m.path}:preview`, frame: prev, fullWidth: prev.width, fullHeight: prev.height })
            this.status('Aperçu embarqué — développement du RAW…', 'busy')
            this.chrono(`aperçu JPEG intégré affiché (${prev.width}×${prev.height})`)
          }
        })
        .catch((e) => console.warn('aperçu embarqué indisponible', e))
    }
    let job = this.decoding.get(sig)
    if (!job) {
      job = this.decodeImage(m, sig, !this.frames.has(id))
      this.decoding.set(sig, job)
      void job.finally(() => this.decoding.delete(sig))
    }
    const f = await job
    if (f && this.wants(id, sig)) this.setFrame(id, f)
    this.gcDecoded()
  }

  private async decodeImage(m: ImageMedia, sig: string, showBusy: boolean): Promise<SourceFrame | null> {
    try {
      if (showBusy) this.status('Décodage…', 'busy')
      const t0 = performance.now()
      const f = await this.platform.decodeImage(m.path, m.develop, this.previewMax)
      if (this.disposed) return null
      const frame: SourceFrame = { key: `img:${m.path}:dev:${JSON.stringify(m.develop)}`, frame: f, fullWidth: f.meta.fullWidth, fullHeight: f.meta.fullHeight }
      this.decoded.set(sig, frame)
      const cam = f.meta.camera ? ` — ${f.meta.camera}` : ''
      this.status(`${f.meta.fullWidth}×${f.meta.fullHeight}${cam} (${Math.round(performance.now() - t0)} ms)`)
      this.chrono(`image développée ${f.width}×${f.height} (décodage + transfert ${Math.round(performance.now() - t0)} ms)`)
      return frame
    } catch (e) {
      if (!this.disposed) this.status(`Décodage impossible : ${e}`, 'error')
      return null
    }
  }

  /** Oublie les photos décodées que plus aucun calque n'affiche ni n'attend. */
  private gcDecoded() {
    const keep = new Set<string>([...this.images.values()].map((s) => s.sig))
    const shown = new Set(this.frames.values())
    for (const [sig, f] of this.decoded) if (!keep.has(sig) && !shown.has(f)) this.decoded.delete(sig)
  }

  // --- Chronométrage de l'ouverture (journal de diagnostic) -------------------

  private openT0 = 0

  /** Appelé quand l'utilisateur a choisi un fichier. */
  markOpenStart(): void {
    this.openT0 = performance.now()
  }

  private chrono(what: string): void {
    if (!this.openT0) return
    this.platform.log('info', `[chrono] ${what} — ${Math.round(performance.now() - this.openT0)} ms après la sélection`)
  }

  // --- Vidéos -------------------------------------------------------------------

  private syncVideo(l: MediaLayer, m: Extract<MediaSource, { kind: 'video' }>) {
    this.dropImage(l.id)
    const v = this.videos.get(l.id)
    const start = m.start ?? 0
    if (!v || v.path !== m.path) {
      if (v) {
        this.closeVideo(l.id)
        this.setFrame(l.id, null)
      }
      this.openVideo(l.id, m.path, m.info, start)
      return
    }
    if (start !== v.start) {
      v.start = start
      if (v.id >= 0) this.requestVideoFrame(v, this.indexAt(v, this.session.get().time))
    }
  }

  private openVideo(layerId: string, path: string, info: VideoInfo, start: number) {
    const v: VideoState = {
      layerId,
      path,
      id: -1,
      fps: info.fps,
      frameCount: Math.max(1, info.frameCount),
      width: info.width,
      height: info.height,
      start,
      nextIndex: -1,
      shownIndex: -1,
      queue: new Queue(),
      wanted: null,
      busy: false,
    }
    this.videos.set(layerId, v)
    this.status('Ouverture de la vidéo…', 'busy')
    this.platform.video
      .open(path)
      .then(({ id, info }) => {
        if (this.videos.get(layerId) !== v) {
          void this.platform.video.close(id)
          return
        }
        Object.assign(v, { id, fps: info.fps, frameCount: Math.max(1, info.frameCount), width: info.width, height: info.height })
        this.status(null)
        this.requestVideoFrame(v, this.indexAt(v, this.session.get().time))
      })
      .catch((e) => {
        if (this.videos.get(layerId) === v) this.status(`Vidéo illisible : ${e}`, 'error')
      })
  }

  private closeVideo(layerId: string) {
    const v = this.videos.get(layerId)
    if (!v) return
    this.videos.delete(layerId)
    if (v.id >= 0) void v.queue.run(() => this.platform.video.close(v.id))
  }

  /** Index dans le fichier de la trame affichée au temps `time` du projet. */
  private indexAt(v: VideoState, time: number): number {
    return videoFrameIndex(time, v.fps, v.start, v.frameCount)
  }

  private ready(): VideoState[] {
    return [...this.videos.values()].filter((v) => v.id >= 0)
  }

  private onTime(time: number) {
    for (const v of this.ready()) this.requestVideoFrame(v, this.indexAt(v, time))
  }

  /** Affiche la trame `index` (déplacement / scrub). Les demandes intermédiaires sont fusionnées. */
  private requestVideoFrame(v: VideoState, index: number) {
    if (index === v.shownIndex) return
    v.wanted = index
    if (v.busy) return
    v.busy = true
    void (async () => {
      try {
        while (v.wanted !== null && this.videos.get(v.layerId) === v) {
          const want = v.wanted
          v.wanted = null
          await this.readVideoFrame(v, want)
        }
      } catch (e) {
        this.status(`Lecture vidéo : ${e}`, 'error')
      } finally {
        v.busy = false
      }
    })()
  }

  /** Livre la trame `index` du fichier ; renvoie l'index livré, ou null (fin de fichier, calque changé). */
  private async readVideoFrame(v: VideoState, index: number, emit = true): Promise<number | null> {
    return v.queue.run(async () => {
      const step = planRead(index, v.nextIndex, v.shownIndex)
      if (step.kind === 'keep') return v.shownIndex
      if (step.kind === 'seek') {
        await this.platform.video.seek(v.id, index, this.previewMax)
        v.nextIndex = index
      }
      // Un peu plus loin dans le flux : les trames intermédiaires sont jetées côté Rust.
      const f = await this.platform.video.nextFrame(v.id, step.kind === 'next' ? step.skipTo : undefined)
      if (!f) {
        v.nextIndex = -1
        return null
      }
      const got = typeof f.meta?.index === 'number' ? f.meta.index : index
      v.nextIndex = got + 1
      if (this.videos.get(v.layerId) !== v) return null
      v.shownIndex = got
      this.setFrame(v.layerId, { key: `vid:${v.path}:${got}:${f.width}`, frame: f, fullWidth: v.width, fullHeight: v.height }, emit)
      return got
    })
  }

  /** Session de la vidéo principale (celle qui cadence la lecture), si elle est ouverte. */
  private main(p: Project): VideoState | undefined {
    const l = mainVideo(p)
    const v = l ? this.videos.get(l.id) : undefined
    return v && v.id >= 0 ? v : undefined
  }

  /** Met les autres vidéos à l'heure `time` du projet (sans notifier). */
  private async syncOthers(time: number, except: VideoState): Promise<void> {
    await Promise.all(
      this.ready()
        .filter((v) => v !== except)
        .map((v) => this.readVideoFrame(v, this.indexAt(v, time), false)),
    )
  }

  /**
   * Lecture : livre la trame `target` du projet (au moins la suivante de celle
   * affichée par la vidéo principale), en sautant les trames intermédiaires si
   * l'affichage a pris du retard ; les autres vidéos suivent. Renvoie l'index
   * livré (trames du projet), ou null en fin de vidéo principale.
   */
  async playAt(target: number): Promise<number | null> {
    const p = this.store.get()
    const v = this.main(p)
    if (!v) return null
    const tfps = p.timeline.fps
    const off = startOffset(v.start, v.fps)
    const index = Math.max(Math.round((target / tfps) * v.fps) + off, v.shownIndex < off ? off : v.shownIndex + 1)
    if (index >= v.frameCount) return null
    const got = await this.readVideoFrame(v, index, false)
    if (got === null) return null
    const frame = Math.round(((got - off) / v.fps) * tfps)
    await this.syncOthers(frame / tfps, v)
    this.emitter.emit()
    return frame
  }

  /** Affiche immédiatement la trame `index` du projet (bouclage de la lecture). */
  async showFrame(index: number): Promise<boolean> {
    const p = this.store.get()
    const v = this.main(p)
    if (!v) return false
    const time = index / p.timeline.fps
    const got = await this.readVideoFrame(v, this.indexAt(v, time), false)
    await this.syncOthers(time, v)
    this.emitter.emit()
    return got !== null
  }

  /** Fermeture de l'onglet : libère les sessions vidéo et ignore les résultats en vol. */
  dispose(): void {
    this.disposed = true
    for (const id of [...this.videos.keys()]) this.closeVideo(id)
    for (const id of [...this.images.keys()]) this.dropImage(id)
    this.decoded.clear()
    this.frames = new Map()
  }

  /** Le projet contient-il une vidéo (lecture cadencée par la vidéo principale) ? */
  get isVideo(): boolean {
    return this.videos.size > 0
  }

  // --- Export / analyse ----------------------------------------------------------

  /** Lecteur pleine résolution depuis la trame `startFrame` du projet. */
  openFullResReader(startFrame: number): Promise<FrameReader> {
    return this.openReader(startFrame, null)
  }

  /**
   * Comme openFullResReader, côté long plafonné à `maxSize` (analyse). Photos
   * décodées une fois ; chaque vidéo a sa session, lue en phase avec le temps
   * du projet (son début compris, dernière image tenue après sa fin).
   */
  async openReader(startFrame: number, maxSize: number | null): Promise<FrameReader> {
    const p = this.store.get()
    const layers = mediaLayers(p)
    if (!layers.length) throw new Error('aucun média')
    const tfps = p.timeline.fps
    const tag = maxSize ? `max${maxSize}` : 'full'
    const mainId = mainVideo(p)?.id
    const stills = new Map<string, SourceFrame>()
    const bySig = new Map<string, Promise<SourceFrame>>()
    interface Reader {
      layerId: string
      path: string
      id: number
      info: VideoInfo
      start: number
      nextIndex: number
      shownIndex: number
      last: SourceFrame | null
    }
    const readers: Reader[] = []
    const close = async () => {
      await Promise.all(readers.map((r) => this.platform.video.close(r.id).catch(() => undefined)))
    }
    try {
      for (const l of layers) {
        const m = l.media
        if (m.kind === 'image') {
          const sig = imageSig(m)
          let job = bySig.get(sig)
          if (!job) {
            job = this.platform
              .decodeImage(m.path, m.develop, maxSize)
              .then((f) => ({ key: `img:${m.path}:${tag}:${JSON.stringify(m.develop)}`, frame: f, fullWidth: f.meta.fullWidth, fullHeight: f.meta.fullHeight }))
            bySig.set(sig, job)
          }
          stills.set(l.id, await job)
        } else {
          const { id, info } = await this.platform.video.open(m.path)
          readers.push({ layerId: l.id, path: m.path, id, info, start: videoStart(l), nextIndex: -1, shownIndex: -1, last: null })
        }
      }
    } catch (e) {
      await close()
      throw e
    }

    const read = async (r: Reader, time: number): Promise<SourceFrame | null> => {
      const want = videoFrameIndex(time, r.info.fps, r.start, r.info.frameCount)
      const step = planRead(want, r.nextIndex, r.shownIndex)
      if (step.kind === 'keep') return r.last
      if (step.kind === 'seek') {
        await this.platform.video.seek(r.id, want, maxSize)
        r.nextIndex = want
      }
      const f = await this.platform.video.nextFrame(r.id, step.kind === 'next' ? step.skipTo : undefined)
      if (!f) {
        // Fin du fichier : la vidéo principale termine la lecture, les autres tiennent leur dernière image.
        r.nextIndex = -1
        return r.layerId === mainId ? null : r.last
      }
      const got = typeof f.meta?.index === 'number' ? f.meta.index : want
      r.nextIndex = got + 1
      r.shownIndex = got
      r.last = { key: `vid${tag}:${r.path}:${got}`, frame: f, fullWidth: r.info.width, fullHeight: r.info.height }
      return r.last
    }

    let index = startFrame
    let ended = false
    return {
      next: async () => {
        if (ended) return null
        const time = index / tfps
        const out = new Map(stills)
        const got = await Promise.all(readers.map((r) => read(r, time)))
        for (let i = 0; i < readers.length; i++) {
          const f = got[i]
          if (!f) {
            if (readers[i].layerId === mainId) ended = true
            else throw new Error('trame vidéo indisponible')
          } else out.set(readers[i].layerId, f)
        }
        if (ended) return null
        index++
        return out
      },
      close,
    }
  }
}
