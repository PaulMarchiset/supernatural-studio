// Implémentation Tauri de Platform. Seul endroit (avec ./index.ts) autorisé à
// importer @tauri-apps/*.

import { Channel, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { ask, open, save } from '@tauri-apps/plugin-dialog'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'

import { packFrame, unpackFrame, type PixelFrame } from '../lib/frame'
import type { AnalysisResult, DecodedInfo, Platform, UpdateInfo } from './types'

/** Les réponses binaires arrivent en ArrayBuffer ; si l'IPC retombe sur
 *  postMessage, elles arrivent en tableau de nombres : on accepte les deux. */
function toBuffer(r: ArrayBuffer | ArrayLike<number> | Uint8Array): ArrayBuffer {
  if (r instanceof ArrayBuffer) return r
  const u = r instanceof Uint8Array ? r : Uint8Array.from(r as ArrayLike<number>)
  return u.buffer.slice(u.byteOffset, u.byteOffset + u.byteLength) as ArrayBuffer
}

const binary = async (cmd: string, args?: Parameters<typeof invoke>[1]): Promise<ArrayBuffer> =>
  toBuffer(await invoke<ArrayBuffer | number[]>(cmd, args))

const frameOrNull = (buf: ArrayBuffer): PixelFrame | null => (buf.byteLength === 0 ? null : unpackFrame(buf))

let nextJob = 1

/** Système, d'après l'agent de la WebView (WebView2 : « Windows NT », WKWebView : « Macintosh »). */
function detectOs(): Platform['os'] {
  const ua = navigator.userAgent
  return /Macintosh|Mac OS X/.test(ua) ? 'macos' : /Windows/.test(ua) ? 'windows' : 'linux'
}

async function checkUpdate(): Promise<UpdateInfo | null> {
  // En développement, l'app n'est pas installée : rien à mettre à jour.
  if (import.meta.env.DEV) return null
  const u = await check()
  if (!u) return null
  return {
    version: u.version,
    notes: u.body,
    async install(onProgress) {
      let done = 0
      let total: number | null = null
      await u.downloadAndInstall((e) => {
        if (e.event === 'Started') total = e.data.contentLength ?? null
        else if (e.event === 'Progress') {
          done += e.data.chunkLength
          onProgress?.(done, total)
        }
      })
      await relaunch()
    },
  }
}

export function createTauriPlatform(): Platform {
  return {
    kind: 'tauri',
    os: detectOs(),

    window: {
      minimize: () => getCurrentWindow().minimize(),
      toggleMaximize: () => getCurrentWindow().toggleMaximize(),
      close: () => getCurrentWindow().close(),
      isMaximized: () => getCurrentWindow().isMaximized(),
      onResized(cb) {
        let un: (() => void) | null = null
        let cancelled = false
        void getCurrentWindow()
          .onResized(() => cb())
          .then((fn) => (cancelled ? fn() : (un = fn)))
        return () => {
          cancelled = true
          un?.()
        }
      },
    },

    reveal: (path, folder) => invoke('reveal_path', { path, folder }),
    openUrl: (url) => invoke('open_url', { url }),

    log(level, message) {
      void invoke('log_frontend', { level, message }).catch(() => undefined)
    },

    async pickOpenFile({ title, filters }) {
      const r = await open({ title, filters, multiple: false, directory: false })
      return typeof r === 'string' ? r : null
    },
    async pickOpenFiles({ title, filters }) {
      const r = await open({ title, filters, multiple: true, directory: false })
      return Array.isArray(r) ? r : typeof r === 'string' ? [r] : []
    },
    confirm: ({ title, message, ok, cancel }) => ask(message, { title, kind: 'warning', okLabel: ok, cancelLabel: cancel }),
    async pickSaveFile({ title, defaultPath, filters }) {
      return (await save({ title, defaultPath, filters })) ?? null
    },
    readText: (path) => invoke<string>('text_read', { path }),
    writeText: (path, contents) => invoke<void>('text_write', { path, contents }),
    onFileDrop(cb) {
      let un: (() => void) | null = null
      let cancelled = false
      void getCurrentWebview()
        .onDragDropEvent((e) => {
          if (e.payload.type === 'drop' && e.payload.paths.length) cb(e.payload.paths)
        })
        .then((fn) => (cancelled ? fn() : (un = fn)))
      return () => {
        cancelled = true
        un?.()
      }
    },

    onOpenRequest(cb) {
      let un: (() => void) | null = null
      let cancelled = false
      const take = () =>
        void invoke<string[]>('open_paths_take')
          .then((paths) => !cancelled && paths.length && cb(paths))
          .catch((e) => console.warn('fichiers ouverts par le système', e))
      void listen('open-paths', take).then((fn) => (cancelled ? fn() : (un = fn)))
      // Fichiers reçus au lancement, avant l'abonnement.
      take()
      return () => {
        cancelled = true
        un?.()
      }
    },
    updates: { check: checkUpdate },

    probeMedia: (path) => invoke('media_probe', { path }),
    mediaInfo: (path) => invoke('media_info', { path }),
    async imagePreview(path, maxSize) {
      return frameOrNull(await binary('image_preview', { path, maxSize }))
    },
    async decodeImage(path, develop, maxSize) {
      const f = unpackFrame(await binary('image_decode', { path, develop, maxSize }))
      return f as PixelFrame & { meta: DecodedInfo }
    },

    video: {
      open: (path) => invoke('video_open', { path }),
      seek: (id, frame, maxSize) => invoke('video_seek', { id, frame, maxSize }),
      async nextFrame(id, skipTo) {
        const f = unpackFrame(await binary('video_next_frame', { id, skipTo: skipTo ?? null }))
        return f.meta?.eof ? null : f
      },
      close: (id) => invoke('video_close', { id }),
    },

    async exportImage(path, format, frame, opts) {
      await invoke('export_image', packFrame(frame, { path, format, dpi: opts?.dpi ?? null }))
    },

    videoExport: {
      begin: (options) => invoke<number>('export_video_begin', { options }),
      async frame(id, frame) {
        await invoke('export_video_frame', packFrame(frame, { id }))
      },
      finish: (id, cancel = false) => invoke<number>('export_video_finish', { id, cancel }),
    },

    analysis: {
      async run(kind, path, onProgress, signal) {
        const job = nextJob++
        const channel = new Channel<{ done: number; total: number }>()
        channel.onmessage = (p) => onProgress(p.done, p.total)
        const abort = () => void invoke('analysis_cancel', { job }).catch(() => undefined)
        signal?.addEventListener('abort', abort, { once: true })
        try {
          return await invoke<AnalysisResult>('analysis_run', { kind, path, job, onProgress: channel })
        } finally {
          signal?.removeEventListener('abort', abort)
        }
      },
      begin: (kind, key, source, fps) => invoke('analysis_stream_begin', { kind, key, source, fps }),
      async frame(job, frame) {
        await invoke('analysis_stream_frame', packFrame(frame, { job }))
      },
      finish: (job) => invoke<AnalysisResult>('analysis_stream_finish', { job }),
      cancel: (job) => invoke('analysis_stream_cancel', { job }),
    },

    cpu: {
      list: () => invoke('cpu_list'),
      async run(op, args, input) {
        return unpackFrame(await binary('cpu_run', packFrame(input, { op, args })))
      },
    },
  }
}
