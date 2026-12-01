// Graphe de rendu : construit à chaque rendu à partir du document.
// fond → calque 0 → calque 1 → ... (groupes récursifs). Calque d'effet :
// passes de l'effet (ping-pong) sur le résultat d'en dessous ; calque média :
// sa trame placée sur le canevas. Puis composition (mode, opacité, masque).
// Le moteur ne connaît les effets que via le registre et leur contrat.

import { resolveParams, valueAt } from '../document/animation'
import { baseScale, invertAffine, isIdentityPlacement, placementMatrix, renderSize, resolvePlacement, type ResolvedPlacement } from '../document/canvas'
import { fadeSignature, resolveFade } from '../document/fade'
import { firstMedia, mediaLayers } from '../document/media'
import type { ParamSchemaMap } from '../document/params'
import type { GroupLayer, Layer, MediaLayer, Project } from '../document/types'
import type { EffectDefinition, GpuPass, PassContext, PassInputRef, ResolvedParams, TextureContext, TextureData } from '../effects/contract'
import { effectRegistry } from '../effects/registry'
import { hexToLinear } from '../lib/color'
import type { SourceFrame } from '../lib/frame'
import { CpuPassCache, type CpuRunner } from './cpu'
import { GL, ShaderError, TargetPool, type Program, type SamplerBinding, type Target, type TargetFormat } from './gl'
import { buildEffectShader, paramUniforms } from './prelude'
import { BLEND_INDEX, COMPOSITE_FRAG, PLACE_FRAG, SOLID_FRAG } from './shaders'
import {
  assetData,
  curveData,
  copyProgram,
  gradientData,
  rasterizeVectorMask,
  solidTex,
  TexCache,
  uploadFrameToTarget,
  type Tex,
} from './textures'

export interface RenderOptions {
  project: Project
  time: number
  /** Trame de chaque calque média (par identifiant de calque). Un calque sans trame est sauté (aperçu). */
  frames: ReadonlyMap<string, SourceFrame>
  exporting: boolean
  /** Précision des cibles intermédiaires : demi-flottant (défaut) ou flottant 32 bits. */
  precision?: 'half' | 'float'
  /**
   * Projet à canevas fixe : côté long maximal du rendu (aperçu). Absent =
   * pleine taille du canevas (export). Sans canevas : la taille de la trame
   * du premier calque média.
   */
  maxSize?: number
  /** Arrête le rendu juste avant ce calque (exclu) : son entrée, pour l'analyse. */
  stopBefore?: string
}

export interface RenderResult {
  /** Cible du pool : l'appelant doit la rendre avec engine.release(). */
  target: Target
  /** Ressources asynchrones (CPU, textures) pas encore prêtes. */
  misses: number
}

/** Taille pleine résolution du rendu : le canevas, sinon la trame du premier calque média (null : rien à rendre). */
export function renderFullSize(project: Project, frames: ReadonlyMap<string, SourceFrame>): [number, number] | null {
  if (project.canvas) return [project.canvas.width, project.canvas.height]
  const first = firstMedia(project)
  const f = first ? frames.get(first.id) : undefined
  return f ? [Math.max(1, f.fullWidth), Math.max(1, f.fullHeight)] : null
}

/** Calque composé tel quel (opacité 1, fusion normale, sans masque ni progression). */
const isPlain = (l: Layer, opacity: number) => opacity >= 1 && l.blend === 'normal' && !l.maskId && !l.fade

// Identité stable d'objets immuables (masques, assets) pour les caches.
const ids = new WeakMap<object, number>()
let nextId = 1
const objId = (o: object) => {
  let id = ids.get(o)
  if (!id) ids.set(o, (id = nextId++))
  return id
}

interface Ctx {
  opts: RenderOptions
  width: number
  height: number
  pxScale: number
  frame: number
  /** Taille pleine résolution de l'image rendue : le canevas, sinon le premier média. */
  fullWidth: number
  fullHeight: number
  /** Couleur linéaire du fond (alpha 0 sans canevas fixe). */
  bgColor: [number, number, number, number]
  /** Fond : entrée de la racine de la pile. */
  bg: Target
  /** « source » des effets, calculée au premier besoin. */
  source: Target | null
}

interface Slot {
  target: Target
  key: string
}

export class Engine {
  readonly g: GL
  readonly pool: TargetPool
  private tex: TexCache
  private cpu: CpuPassCache
  private copy: Program
  private composite: Program
  private white: Tex
  private black: Tex
  /**
   * Cibles persistantes : `bg` (le fond) et, par calque média, `<id>:up`
   * (trame téléversée), `<id>:layer` (placée, transparente autour) et
   * `<id>:bg` (placée sur le fond).
   */
  private slots = new Map<string, Slot>()
  /** Format des cibles du rendu en cours. */
  private fmt: TargetFormat = 'rgba16f'
  private asyncTex = new Map<string, Promise<void>>()
  private asyncMisses = 0
  /** Dernière clé construite par texture d'effet (affichée pendant un nouveau calcul). */
  private lastTexKey = new Map<string, string>()
  /** Erreurs par calque (compilation GLSL, effet manquant, op CPU). */
  readonly errors = new Map<string, string>()

  private onAsyncReady: () => void

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas, cpuRunner: CpuRunner, onAsyncReady: () => void) {
    this.onAsyncReady = onAsyncReady
    this.g = new GL(canvas)
    this.pool = new TargetPool(this.g)
    this.tex = new TexCache(this.g)
    this.cpu = new CpuPassCache(this.g, cpuRunner, onAsyncReady)
    this.copy = copyProgram(this.g)
    this.composite = this.g.program(COMPOSITE_FRAG)
    this.white = solidTex(this.g, [1, 1, 1, 1])
    this.black = solidTex(this.g, [0, 0, 0, 1])
  }

  release(t: Target): void {
    this.pool.release(t)
  }

  /** Attend les calculs asynchrones (export). */
  async settle(): Promise<void> {
    await this.cpu.settle()
    while (this.asyncTex.size) await Promise.all([...this.asyncTex.values()])
  }

  /** Cible persistante `name` de taille et format donnés ; `fill` la redessine quand la clé change. */
  private slot(name: string, w: number, h: number, key: string, fill: (t: Target) => void): Target {
    let sl = this.slots.get(name)
    const same = (t: Target) => t.width === w && t.height === h && t.format === this.fmt
    if (sl && sl.key === key && same(sl.target)) return sl.target
    if (!sl || !same(sl.target)) {
      if (sl) this.g.deleteTarget(sl.target)
      const target = this.g.createTarget(w, h, this.fmt)
      target.persistent = true
      sl = { target, key: '' }
      this.slots.set(name, sl)
      this.pool.trim()
    }
    fill(sl.target)
    sl.key = key
    return sl.target
  }

  /** Libère les cibles des calques média qui ne sont plus dans le projet. */
  private sweepSlots(project: Project) {
    const live = new Set(mediaLayers(project).map((l) => l.id))
    for (const [name, sl] of this.slots) {
      if (name === 'bg' || name === 'clear' || live.has(name.slice(0, name.lastIndexOf(':')))) continue
      this.g.deleteTarget(sl.target)
      this.slots.delete(name)
    }
  }

  private uploadMedia(layerId: string, src: SourceFrame): Target {
    const f = src.frame
    return this.slot(`${layerId}:up`, f.width, f.height, src.key, (t) => uploadFrameToTarget(this.g, f, t, this.copy))
  }

  /** Cible transparente (point de départ d'un groupe isolé), persistante. */
  private transparent(ctx: Pick<Ctx, 'width' | 'height'>): Target {
    return this.slot('clear', ctx.width, ctx.height, 'clear', (t) => this.g.draw(this.g.program(SOLID_FRAG), t, { u_color: [0, 0, 0, 0] }, {}))
  }

  private background(ctx: Pick<Ctx, 'width' | 'height' | 'bgColor'>): Target {
    return this.slot('bg', ctx.width, ctx.height, ctx.bgColor.join(','), (t) =>
      this.g.draw(this.g.program(SOLID_FRAG), t, { u_color: ctx.bgColor }, {}),
    )
  }

  /**
   * Trame du calque placée sur le canevas, à la taille du rendu. `overBg` :
   * par-dessus le fond (calque du bas composé tel quel), sinon transparente
   * autour du média, pour la composition. Sans canevas fixe, le premier média
   * à placement neutre est sa trame téléversée elle-même.
   */
  private placeMedia(layer: MediaLayer, src: SourceFrame, ctx: Ctx, overBg: boolean): { target: Target; pl: ResolvedPlacement } {
    const media = this.uploadMedia(layer.id, src)
    const pl = resolvePlacement(layer.placement, ctx.opts.time)
    const project = ctx.opts.project
    const { width: w, height: h } = ctx
    if (
      overBg &&
      !project.canvas &&
      firstMedia(project)?.id === layer.id &&
      isIdentityPlacement(layer.placement) &&
      media.width === w &&
      media.height === h
    )
      return { target: media, pl }
    const cw = ctx.fullWidth
    const ch = ctx.fullHeight
    const key = `${src.key}|${cw}x${ch}|${overBg ? ctx.bgColor.join(',') : '-'}|${JSON.stringify(pl)}`
    const target = this.slot(`${layer.id}:${overBg ? 'bg' : 'layer'}`, w, h, key, (t) => {
      const mw = Math.max(1, src.fullWidth)
      const mh = Math.max(1, src.fullHeight)
      const inv = invertAffine(placementMatrix(cw, ch, mw, mh, pl))
      // Pixels média par pixel de rendu, puis texels de la trame (aperçu réduit) par pixel de rendu.
      const s = baseScale(pl.fit, mw, mh, cw, ch) * pl.scale
      const mediaPerPx = cw / w / s
      const texelsPerPx = mediaPerPx * (media.width / mw)
      this.g.draw(
        this.g.program(PLACE_FRAG),
        t,
        {
          u_canvas: [cw, ch],
          u_resolution: [w, h],
          u_media: [mw, mh],
          u_row0: [inv.a, inv.c, inv.e],
          u_row1: [inv.b, inv.d, inv.f],
          u_mediaPerPx: mediaPerPx,
          u_taps: Math.max(1, Math.min(8, Math.ceil(texelsPerPx - 0.25))),
          u_overBg: overBg,
          u_bg: ctx.bgColor,
        },
        { u_tex: { tex: media.tex } },
      )
    })
    return { target, pl }
  }

  /**
   * « source » des effets : le premier calque média placé sur le fond, sans
   * effet (le fond seul s'il n'y en a pas ou si sa trame manque encore).
   */
  private sourceTarget(ctx: Ctx): Target {
    if (ctx.source) return ctx.source
    const first = firstMedia(ctx.opts.project)
    const f = first ? ctx.opts.frames.get(first.id) : undefined
    ctx.source = first && f ? this.placeMedia(first, f, ctx, true).target : ctx.bg
    return ctx.source
  }

  render(opts: RenderOptions): RenderResult {
    this.fmt = opts.precision === 'float' && this.g.floatLinear ? 'rgba32f' : 'rgba16f'
    const project = opts.project
    const full = renderFullSize(project, opts.frames)
    if (!full) throw new Error('rien à rendre : ni canevas ni média')
    const [fullWidth, fullHeight] = full
    const canvas = project.canvas
    const first = firstMedia(project)
    const firstFrame = first ? opts.frames.get(first.id)?.frame : undefined
    // Sans canevas : la taille de la trame du premier média (aperçu réduit au décodage).
    const [width, height] = canvas ? renderSize(canvas.width, canvas.height, opts.maxSize) : [firstFrame!.width, firstFrame!.height]
    const bgColor: [number, number, number, number] = canvas ? [...hexToLinear(canvas.background), 1] : [0, 0, 0, 0]
    this.cpu.beginRender()
    this.asyncMisses = 0
    this.errors.clear()
    const base = { width, height, bgColor }
    const ctx: Ctx = {
      opts,
      ...base,
      pxScale: width / Math.max(1, fullWidth),
      frame: Math.round(opts.time * project.timeline.fps),
      fullWidth,
      fullHeight,
      bg: this.background(base),
      source: null,
    }
    const out = this.renderList(project.layers, ctx.bg, `bg:${width}x${height}:${bgColor.join(',')}`, ctx)
    let target = out.target
    if (target.persistent) {
      // Fond ou média seul : copie pour que l'appelant possède toujours une cible du pool.
      const src = target
      target = this.pool.acquire(src.width, src.height, this.fmt)
      this.g.draw(this.copy, target, {}, { u_tex: { tex: src.tex } })
    }
    this.sweepSlots(project)
    this.tex.sweep()
    this.cpu.sweep()
    return { target, misses: this.cpu.misses + this.asyncMisses }
  }

  private renderList(layers: Layer[], input: Target, sig: string, ctx: Ctx): { target: Target; sig: string; stopped?: boolean } {
    let current = input
    for (const layer of layers) {
      if (layer.id === ctx.opts.stopBefore) return { target: current, sig, stopped: true }
      if (!layer.visible) continue
      const opacity = Number(valueAt(layer.opacity, ctx.opts.time) ?? 1)
      if (opacity <= 0) continue
      let top: Target
      let layerSig: string
      try {
        if (layer.kind === 'media') {
          const frame = ctx.opts.frames.get(layer.id)
          if (!frame) {
            // Trame pas encore décodée (aperçu) : le calque attend.
            if (ctx.opts.exporting) throw new Error(`trame manquante pour le média « ${layer.name} »`)
            continue
          }
          // Calque du bas composé tel quel : placé directement sur le fond (une passe).
          const direct = current === ctx.bg && isPlain(layer, opacity)
          const placed = this.placeMedia(layer, frame, ctx, direct)
          layerSig = `${sig}>${layer.id}:${frame.key}:${JSON.stringify(placed.pl)}`
          if (direct) {
            current = placed.target
            sig = `${layerSig}|normal:1`
            continue
          }
          top = placed.target
        } else if (layer.kind === 'group') {
          // Isolé : le contenu part d'une image transparente, ses effets ne voient que lui.
          const start = layer.isolate ? this.transparent(ctx) : current
          const r = this.renderList(layer.children, start, layer.isolate ? `iso:${current.width}x${current.height}` : sig, ctx)
          if (r.stopped) {
            // Calque visé dans ce groupe : son entrée est le rendu interne du groupe.
            if (current !== input && current !== r.target) this.pool.release(current)
            return r
          }
          top = r.target
          layerSig = r.sig
        } else {
          const def = effectRegistry.get(layer.effectId)
          if (!def) {
            this.errors.set(layer.id, `Effet inconnu : ${layer.effectId}`)
            continue
          }
          const params = resolveParams(layer.params, def.params, ctx.opts.time)
          layerSig = `${sig}>${layer.id}:${layer.effectId}:${JSON.stringify(params)}`
          top = this.runEffect(def, layer, params, current, sig, ctx)
        }
      } catch (e) {
        if (ctx.opts.exporting && layer.kind === 'media') throw e
        this.errors.set(layer.id, e instanceof ShaderError ? e.message : e instanceof Error ? e.message : String(e))
        console.error(`[moteur] calque ${layer.name}`, e)
        continue
      }
      const composed = this.compose(current, top, layer, opacity, ctx)
      if (top !== current && top !== input) this.pool.release(top)
      if (current !== input) this.pool.release(current)
      current = composed
      sig = `${layerSig}|${layer.blend}:${opacity}:${layer.maskId ?? ''}:${layer.maskInvert}:${fadeSignature(resolveFade(layer.fade, ctx.opts.time))}`
    }
    return { target: current, sig }
  }

  private compose(below: Target, top: Target, layer: Layer | GroupLayer, opacity: number, ctx: Ctx): Target {
    const out = this.pool.acquire(below.width, below.height, this.fmt)
    const mask = this.maskTex(layer, ctx)
    const fade = resolveFade(layer.fade, ctx.opts.time)
    const w = below.width
    const h = below.height
    this.g.draw(
      this.composite,
      out,
      {
        u_mode: BLEND_INDEX[layer.blend] ?? 0,
        u_opacity: opacity,
        u_hasMask: !!mask,
        u_maskInvert: layer.maskInvert,
        u_fadeKind: fade ? (fade.kind === 'linear' ? 1 : 2) : 0,
        u_fadeA: fade ? [fade.start[0] * w, fade.start[1] * h] : [0, 0],
        u_fadeB: fade ? [fade.end[0] * w, fade.end[1] * h] : [0, 0],
        u_fadeInvert: fade?.invert ?? false,
        u_size: [w, h],
      },
      { u_below: { tex: below.tex }, u_top: { tex: top.tex }, u_mask: { tex: (mask ?? this.white).tex } },
    )
    return out
  }

  private maskTex(layer: Layer, ctx: Ctx): Tex | null {
    if (!layer.maskId) return null
    const mask = ctx.opts.project.masks[layer.maskId]
    if (!mask) return null
    if (mask.kind === 'vector')
      return this.tex.get(`mask:${objId(mask)}:${ctx.width}x${ctx.height}`, () =>
        rasterizeVectorMask(mask, ctx.width, ctx.height, ctx.pxScale),
      )
    const asset = ctx.opts.project.assets[mask.assetId]
    return asset ? this.tex.get(`asset:${objId(asset)}`, () => assetData(asset)) : null
  }

  private programFor(def: EffectDefinition, pass: GpuPass): Program {
    return this.g.program(buildEffectShader(def.params, pass.frag))
  }

  /** Samplers de paramètres (dégradés, assets). */
  private paramSamplers(schema: ParamSchemaMap, params: ResolvedParams, ctx: Ctx): {
    samplers: Record<string, SamplerBinding>
    uniforms: Record<string, number[]>
  } {
    const samplers: Record<string, SamplerBinding> = {}
    const uniforms: Record<string, number[]> = {}
    for (const [key, s] of Object.entries(schema)) {
      if (s.type === 'gradient') {
        const stops = params[key] as Parameters<typeof gradientData>[0]
        samplers[`u_${key}`] = { tex: this.tex.get(`grad:${JSON.stringify(stops)}`, () => gradientData(stops)).tex }
      } else if (s.type === 'curve') {
        const pts = params[key]
        samplers[`u_${key}`] = { tex: this.tex.get(`curve:${JSON.stringify(pts)}`, () => curveData(pts)).tex }
      } else if (s.type === 'asset') {
        const id = params[key] as string | null
        const asset = id ? ctx.opts.project.assets[id] : undefined
        const t = asset ? this.tex.get(`asset:${objId(asset)}`, () => assetData(asset)) : this.black
        samplers[`u_${key}`] = { tex: t.tex }
        uniforms[`u_${key}Size`] = [t.width, t.height]
      }
    }
    return { samplers, uniforms }
  }

  /** Texture fournie par l'effet (`texture:<nom>`), construite éventuellement en asynchrone. */
  private effectTexture(def: EffectDefinition, name: string, params: ResolvedParams, tctx: TextureContext): Tex {
    const res = def.textures?.[name]
    if (!res) throw new Error(`texture "${name}" non déclarée dans ${def.id}.textures`)
    const slot = `fx:${def.id}:${name}`
    const key = `${slot}:${res.key(params, tctx)}`
    const hit = this.tex.peek(key)
    if (hit) {
      this.lastTexKey.set(slot, key)
      return hit
    }
    // Calcul asynchrone déjà en cours pour cette clé : ne pas le relancer.
    if (!this.asyncTex.has(key)) {
      const built = res.build(params, tctx)
      if (!(built instanceof Promise)) {
        this.lastTexKey.set(slot, key)
        return this.tex.set(key, built)
      }
      const p = built
        .then((d: TextureData) => {
          this.tex.set(key, d)
          this.lastTexKey.set(slot, key)
        })
        .catch((e) => console.error(`[moteur] texture ${key}`, e))
        .finally(() => {
          this.asyncTex.delete(key)
          this.onAsyncReady()
        })
      this.asyncTex.set(key, p)
    }
    this.asyncMisses++
    // En attendant : la version précédente plutôt que du noir.
    const last = this.lastTexKey.get(slot)
    return (last && this.tex.peek(last)) || this.black
  }

  private runEffect(def: EffectDefinition, layer: Layer, params: ResolvedParams, input: Target, sig: string, ctx: Ctx): Target {
    const layerId = layer.id
    const source = this.sourceTarget(ctx)
    const mask = this.maskTex(layer, ctx)
    const scope = new Set<Target>()
    const named = new Map<string, Target>()
    let prev = input
    const base: Omit<PassContext, 'width' | 'height' | 'iteration'> = {
      inputWidth: input.width,
      inputHeight: input.height,
      imageWidth: ctx.fullWidth,
      imageHeight: ctx.fullHeight,
      pxScale: ctx.pxScale,
      time: ctx.opts.time,
      frame: ctx.frame,
      fps: ctx.opts.project.timeline.fps,
      duration: ctx.opts.project.timeline.duration,
      exporting: ctx.opts.exporting,
      layerId,
    }
    const resolveRef = (ref: PassInputRef): Tex | Target => {
      if (ref === 'input') return input
      if (ref === 'previous') return prev
      if (ref === 'source') return source
      if (ref === 'mask') return mask ?? this.white
      if (ref.startsWith('pass:')) {
        const t = named.get(ref.slice(5))
        if (!t) throw new Error(`${def.id} : passe "${ref.slice(5)}" inconnue ou pas encore exécutée`)
        return t
      }
      if (ref.startsWith('texture:')) return this.effectTexture(def, ref.slice(8), params, base)
      if (ref.startsWith('asset:')) {
        const id = params[ref.slice(6)] as string | null
        const asset = id ? ctx.opts.project.assets[id] : undefined
        return asset ? this.tex.get(`asset:${objId(asset)}`, () => assetData(asset)) : this.black
      }
      throw new Error(`${def.id} : entrée inconnue ${ref}`)
    }
    const isNamed = (t: Target) => [...named.values()].includes(t)
    const autoUniforms = paramUniforms(def.params, params)
    const paramTex = this.paramSamplers(def.params, params, ctx)

    def.passes.forEach((pass, pi) => {
      // Passe désactivée par un réglage : la sortie précédente est conservée.
      if (pass.enabled && !pass.enabled(params, { ...base, width: prev.width, height: prev.height, iteration: 0 })) return
      if (pass.kind === 'cpu') {
        const src = resolveRef(pass.input ?? 'previous') as Target
        if (!('fbo' in src)) throw new Error(`${def.id} : une passe CPU doit lire une sortie de passe`)
        const args = pass.args?.(params, { ...base, width: src.width, height: src.height, iteration: 0 }) ?? null
        const key = `${sig}|${layerId}|${pi}|${JSON.stringify(args)}|${src.width}x${src.height}`
        const out = this.cpu.resolve(`${layerId}:${pi}`, key, src, pass.op, args, !ctx.opts.exporting)
        const err = this.cpu.error(`${layerId}:${pi}`)
        if (err) this.errors.set(layerId, err)
        prev = out ?? src
        if (pass.id) named.set(pass.id, prev)
        return
      }
      const program = this.programFor(def, pass)
      const sizeCtx = { ...base, width: prev.width, height: prev.height, iteration: 0 }
      const [w, h] =
        typeof pass.size === 'function'
          ? pass.size(params, sizeCtx)
          : [Math.max(1, Math.round(input.width * (pass.size ?? 1))), Math.max(1, Math.round(input.height * (pass.size ?? 1)))]
      const repeat = Math.max(1, Math.floor(typeof pass.repeat === 'function' ? pass.repeat(params, sizeCtx) : (pass.repeat ?? 1)))
      for (let it = 0; it < repeat; it++) {
        const pctx: PassContext = { ...base, width: w, height: h, iteration: it }
        const target = this.pool.acquire(w, h, pass.format === 'rgba32f' ? 'rgba32f' : this.fmt, pass.filter ?? 'linear')
        scope.add(target)
        const samplers: Record<string, SamplerBinding> = {
          u_input: { tex: input.tex },
          u_previous: { tex: prev.tex },
          u_source: { tex: source.tex },
          u_mask: { tex: (mask ?? this.white).tex },
          ...paramTex.samplers,
        }
        for (const [name, ref] of Object.entries(pass.inputs ?? {})) {
          const t = resolveRef(ref)
          samplers[name] = { tex: t.tex, target: 'target' in t ? t.target : undefined }
        }
        this.g.draw(
          program,
          target,
          {
            u_resolution: [w, h],
            u_texel: [1 / w, 1 / h],
            u_inputSize: [input.width, input.height],
            u_imageSize: [ctx.fullWidth, ctx.fullHeight],
            u_pxScale: ctx.pxScale,
            u_time: ctx.opts.time,
            u_frame: ctx.frame,
            u_iteration: it,
            ...autoUniforms,
            ...paramTex.uniforms,
            ...(pass.uniforms?.(params, pctx) ?? {}),
          },
          samplers,
        )
        if (scope.has(prev) && !isNamed(prev)) {
          this.pool.release(prev)
          scope.delete(prev)
        }
        prev = target
      }
      if (pass.id) named.set(pass.id, prev)
    })
    for (const t of scope) if (t !== prev) this.pool.release(t)
    return prev
  }
}
