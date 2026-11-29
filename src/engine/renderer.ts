// Renderer : boucle d'aperçu (rendu à la demande, affichage avec la vue),
// et rendu pleine résolution pour l'export (lecture par bandes).

import type { DocumentStore } from '../document/store'
import type { SessionStore } from '../document/session'
import { firstMedia, mediaLayers } from '../document/media'
import type { PixelFrame, SourceFrame } from '../lib/frame'
import { Emitter } from '../lib/util'
import { makeView } from '../lib/view'
import type { RenderFrameOptions, RenderStats, RendererApi } from './api'
import type { CpuRunner } from './cpu'
import { Engine, renderFullSize } from './graph'
import { describeContext, type Target } from './gl'
import { DISPLAY_FRAG, ENCODE_FRAG } from './shaders'

export interface RendererDeps {
  store: DocumentStore
  session: SessionStore
  /** Trames courantes de l'aperçu, par calque média (fournies par le module media). */
  getFrames: () => ReadonlyMap<string, SourceFrame>
  subscribeFrames: (fn: () => void) => () => void
  cpuRunner: CpuRunner
  /** Côté long maximal de l'aperçu d'un canevas fixe (celui de l'aperçu du média). */
  previewMax?: number
  /** Journal de diagnostic (terminal de `tauri dev`). */
  log?: (message: string) => void
}

const STRIP = 256

const EMPTY_STATS: RenderStats = { graphMs: 0, width: 0, height: 0, fullWidth: 0, fullHeight: 0, mediaWidth: 0, mediaHeight: 0, mediaSizes: {}, busy: false }

export class Renderer implements RendererApi {
  private engine: Engine | null = null
  private canvas: HTMLCanvasElement | null = null
  private final: Target | null = null
  private graphDirty = true
  private displayDirty = true
  private raf = 0
  private unsubs: (() => void)[] = []
  private resize: ResizeObserver | null = null
  private exporting = false
  private emitter = new Emitter()
  private _stats: RenderStats = EMPTY_STATS

  private deps: RendererDeps
  constructor(deps: RendererDeps) {
    this.deps = deps
  }

  attach(canvas: HTMLCanvasElement): void {
    if (this.canvas === canvas) return
    this.detach()
    this.canvas = canvas
    try {
      this.engine = new Engine(canvas, this.deps.cpuRunner, () => this.invalidate())
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e)
      console.error('[moteur] initialisation WebGL2 impossible', e)
      this.deps.session.setStatus(`Moteur de rendu indisponible : ${msg}`, 'error')
      this.canvas = null
      return
    }
    this.deps.log?.(`[gl] ${describeContext(this.engine.g.gl)}`)
    canvas.addEventListener('webglcontextlost', this.onContextLost)
    let lastProject = this.deps.store.get()
    let lastTime = this.deps.session.get().time
    this.unsubs.push(
      this.deps.store.subscribe((p) => {
        if (p !== lastProject) this.invalidate()
        lastProject = p
      }),
      this.deps.session.subscribe((s) => {
        if (s.time !== lastTime) this.invalidate()
        lastTime = s.time
        this.displayDirty = true
        this.schedule()
      }),
      this.deps.subscribeFrames(() => this.invalidate()),
    )
    this.resize = new ResizeObserver(() => {
      this.displayDirty = true
      this.schedule()
    })
    this.resize.observe(canvas)
    this.invalidate()
  }

  detach(): void {
    cancelAnimationFrame(this.raf)
    // Sans cette remise à zéro, schedule() croit qu'une trame est déjà
    // programmée et le viewer ne se redessine plus jamais (double montage
    // de React en mode strict).
    this.raf = 0
    this.unsubs.forEach((u) => u())
    this.unsubs = []
    this.resize?.disconnect()
    this.canvas?.removeEventListener('webglcontextlost', this.onContextLost)
    this.canvas = null
    this.engine = null
    this.final = null
  }

  private onContextLost = (e: Event) => {
    e.preventDefault()
    this.deps.session.setStatus('Contexte WebGL perdu (mémoire GPU ?). Rechargez la fenêtre.', 'error')
  }

  layerErrors(): ReadonlyMap<string, string> {
    return this.engine?.errors ?? new Map()
  }

  stats(): RenderStats {
    return this._stats
  }

  subscribe(fn: () => void): () => void {
    return this.emitter.subscribe(fn)
  }

  private invalidate = () => {
    this.graphDirty = true
    this.displayDirty = true
    this.schedule()
  }

  private schedule() {
    if (!this.raf && this.engine) this.raf = requestAnimationFrame(this.frame)
  }

  private frame = () => {
    this.raf = 0
    const engine = this.engine
    const canvas = this.canvas
    if (!engine || !canvas || this.exporting) return
    if (this.graphDirty) {
      this.graphDirty = false
      if (this.final) engine.release(this.final)
      this.final = null
      const frames = this.deps.getFrames()
      const project = this.deps.store.get()
      const full = renderFullSize(project, frames)
      if (full) {
        const t0 = performance.now()
        const r = engine.render({ project, time: this.deps.session.get().time, frames, exporting: false, maxSize: this.deps.previewMax ?? 2560 })
        this.final = r.target
        const mediaSizes: Record<string, [number, number]> = {}
        for (const l of mediaLayers(project)) {
          const f = frames.get(l.id)
          if (f) mediaSizes[l.id] = [f.fullWidth, f.fullHeight]
        }
        const first = firstMedia(project)
        const [mw, mh] = (first && mediaSizes[first.id]) || [0, 0]
        this._stats = {
          graphMs: performance.now() - t0,
          width: r.target.width,
          height: r.target.height,
          // Projet à canevas fixe : l'image est le canevas ; sinon le premier média.
          fullWidth: full[0],
          fullHeight: full[1],
          mediaWidth: mw,
          mediaHeight: mh,
          mediaSizes,
          busy: r.misses > 0,
        }
      } else this._stats = EMPTY_STATS
      this.emitter.emit()
      this.displayDirty = true
    }
    if (this.displayDirty) {
      this.displayDirty = false
      this.display(engine, canvas)
    }
  }

  private display(engine: Engine, canvas: HTMLCanvasElement) {
    const dpr = window.devicePixelRatio || 1
    const cw = Math.max(1, Math.round(canvas.clientWidth * dpr))
    const ch = Math.max(1, Math.round(canvas.clientHeight * dpr))
    if (canvas.width !== cw || canvas.height !== ch) {
      canvas.width = cw
      canvas.height = ch
    }
    const gl = engine.g.gl
    const bg = [0.075, 0.078, 0.086]
    if (!this.final || !this._stats.fullWidth) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null)
      gl.viewport(0, 0, cw, ch)
      gl.clearColor(bg[0], bg[1], bg[2], 1)
      gl.clear(gl.COLOR_BUFFER_BIT)
      return
    }
    const v = this.deps.session.get().view
    const view = makeView({
      viewWidth: canvas.clientWidth,
      viewHeight: canvas.clientHeight,
      imageWidth: this._stats.fullWidth,
      imageHeight: this._stats.fullHeight,
      ...v,
    })
    const [x, y, w, h] = view.imageRect()
    engine.g.draw(
      engine.g.program(DISPLAY_FRAG),
      null,
      { u_canvas: [cw, ch], u_rect: [x * dpr, y * dpr, w * dpr, h * dpr], u_bg: bg },
      { u_tex: { tex: this.final.tex } },
    )
  }

  async renderFrame(opts: RenderFrameOptions): Promise<PixelFrame> {
    const engine = this.engine
    if (!engine) throw new Error('moteur non initialisé')
    this.exporting = true
    try {
      // Les passes CPU / textures asynchrones se résolvent en plusieurs tours.
      let result = null
      for (let attempt = 0; attempt < 16; attempt++) {
        const r = engine.render({
          project: this.deps.store.get(),
          time: opts.time,
          frames: opts.frames,
          exporting: true,
          precision: opts.precision ?? (opts.encoding === 'f32' ? 'float' : 'half'),
          maxSize: opts.maxSize,
          stopBefore: opts.stopBefore,
        })
        if (r.misses === 0) {
          result = r.target
          break
        }
        engine.release(r.target)
        await engine.settle()
        if (engine.errors.size) throw new Error([...engine.errors.values()].join('\n'))
      }
      if (!result) throw new Error("des ressources asynchrones ne se sont pas résolues pendant l'export")
      const frame = opts.encoding === 'f32' ? this.readLinear(engine, result) : this.readEncoded(engine, result, opts.encoding)
      engine.release(result)
      return frame
    } finally {
      // Les cibles 32 bits pleine résolution sont lourdes : rendues au GPU tout de suite.
      if (opts.precision === 'float' || opts.encoding === 'f32') engine.pool.trim()
      this.exporting = false
      this.invalidate()
    }
  }

  /** Lecture flottante linéaire, non bornée vers le haut (TIFF 32 bits). */
  private readLinear(engine: Engine, t: Target): PixelFrame {
    const { width, height } = t
    const out = new Float32Array(width * height * 4)
    for (let y0 = 0; y0 < height; y0 += STRIP) {
      const rows = Math.min(STRIP, height - y0)
      const view = out.subarray(y0 * width * 4, (y0 + rows) * width * 4)
      engine.g.readFloat(t, 0, y0, width, rows, view)
    }
    for (let i = 0; i < out.length; i++) {
      const v = out[i]
      out[i] = i % 4 === 3 ? Math.min(1, Math.max(0, v)) : v > 0 ? v : 0
    }
    return { width, height, dtype: 'f32', colorSpace: 'linear', data: out }
  }

  private readEncoded(engine: Engine, t: Target, encoding: 'u8' | 'u16'): PixelFrame {
    const { width, height } = t
    const out = encoding === 'u8' ? new Uint8Array(width * height * 4) : new Uint16Array(width * height * 4)
    const scale = encoding === 'u8' ? 255 : 65535
    const strip = engine.pool.acquire(width, STRIP, 'rgba32f', 'nearest')
    const buf = new Float32Array(width * STRIP * 4)
    const program = engine.g.program(ENCODE_FRAG)
    try {
      for (let y0 = 0; y0 < height; y0 += STRIP) {
        const rows = Math.min(STRIP, height - y0)
        engine.g.draw(
          program,
          strip,
          { u_size: [width, height], u_y0: y0, u_dither8: encoding === 'u8' },
          { u_tex: { tex: t.tex } },
          [0, 0, width, rows],
        )
        const view = buf.subarray(0, width * rows * 4)
        engine.g.readFloat(strip, 0, 0, width, rows, view)
        const base = y0 * width * 4
        for (let i = 0; i < view.length; i++) out[base + i] = Math.round(view[i] * scale)
      }
    } finally {
      engine.pool.release(strip)
    }
    return { width, height, dtype: encoding, colorSpace: 'srgb', data: out }
  }
}
