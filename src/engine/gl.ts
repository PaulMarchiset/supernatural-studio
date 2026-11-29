// Couche WebGL2 minimale : contexte, programmes (avec réflexion des uniforms),
// cibles de rendu, dessin plein écran. Aucune connaissance des effets.

export type TargetFormat = 'rgba16f' | 'rgba32f' | 'rgba8'

export interface Target {
  tex: WebGLTexture
  fbo: WebGLFramebuffer
  width: number
  height: number
  format: TargetFormat
  /** Les cibles persistantes (source, caches) ne retournent jamais au pool. */
  persistent?: boolean
}

export type Uniform = number | boolean | number[] | Float32Array | Int32Array

export interface SamplerBinding {
  tex: WebGLTexture
  /** 2D par défaut. */
  target?: number
}

interface UniformInfo {
  loc: WebGLUniformLocation
  type: number
  size: number
}

export class Program {
  readonly uniforms = new Map<string, UniformInfo>()
  readonly gl: WebGL2RenderingContext
  readonly handle: WebGLProgram
  constructor(gl: WebGL2RenderingContext, handle: WebGLProgram) {
    this.gl = gl
    this.handle = handle
    const n = gl.getProgramParameter(handle, gl.ACTIVE_UNIFORMS) as number
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(handle, i)
      if (!info) continue
      const name = info.name.replace(/\[0\]$/, '')
      const loc = gl.getUniformLocation(handle, info.name)
      if (loc) this.uniforms.set(name, { loc, type: info.type, size: info.size })
    }
  }

  has(name: string): boolean {
    return this.uniforms.has(name)
  }

  isSampler(name: string): boolean {
    const u = this.uniforms.get(name)
    if (!u) return false
    const gl = this.gl
    return u.type === gl.SAMPLER_2D || u.type === gl.SAMPLER_3D || u.type === gl.UNSIGNED_INT_SAMPLER_2D
  }

  set(name: string, value: Uniform): void {
    const u = this.uniforms.get(name)
    if (!u) return
    const gl = this.gl
    const arr = typeof value === 'number' || typeof value === 'boolean' ? null : value
    const num = typeof value === 'boolean' ? (value ? 1 : 0) : (value as number)
    switch (u.type) {
      case gl.FLOAT:
        if (arr) gl.uniform1fv(u.loc, arr as Float32List)
        else gl.uniform1f(u.loc, num)
        break
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.loc, arr as Float32List)
        break
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.loc, arr as Float32List)
        break
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.loc, arr as Float32List)
        break
      case gl.FLOAT_MAT3:
        gl.uniformMatrix3fv(u.loc, false, arr as Float32List)
        break
      case gl.FLOAT_MAT4:
        gl.uniformMatrix4fv(u.loc, false, arr as Float32List)
        break
      case gl.INT:
      case gl.BOOL:
        if (arr) gl.uniform1iv(u.loc, Int32Array.from(arr as ArrayLike<number>))
        else gl.uniform1i(u.loc, Math.round(num))
        break
      case gl.INT_VEC2:
      case gl.BOOL_VEC2:
        gl.uniform2iv(u.loc, Int32Array.from(arr as ArrayLike<number>))
        break
      case gl.INT_VEC3:
      case gl.BOOL_VEC3:
        gl.uniform3iv(u.loc, Int32Array.from(arr as ArrayLike<number>))
        break
      case gl.INT_VEC4:
      case gl.BOOL_VEC4:
        gl.uniform4iv(u.loc, Int32Array.from(arr as ArrayLike<number>))
        break
      case gl.SAMPLER_2D:
      case gl.SAMPLER_3D:
      case gl.SAMPLER_2D_ARRAY:
      case gl.INT_SAMPLER_2D:
      case gl.UNSIGNED_INT_SAMPLER_2D:
        // Unité de texture.
        gl.uniform1i(u.loc, Math.round(num))
        break
      default:
        break
    }
  }
}

/** Description du contexte (GPU réellement utilisé, extensions clés) pour le diagnostic. */
export function describeContext(gl: WebGL2RenderingContext): string {
  const dbg = gl.getExtension('WEBGL_debug_renderer_info')
  const renderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)
  const vendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR)
  const ext = ['EXT_color_buffer_float', 'OES_texture_float_linear', 'EXT_color_buffer_half_float']
    .map((e) => `${e}=${gl.getExtension(e) ? 'oui' : 'non'}`)
    .join(' ')
  return `GPU : ${renderer} (${vendor}) · ${gl.getParameter(gl.VERSION)} · max texture ${gl.getParameter(gl.MAX_TEXTURE_SIZE)} · ${ext} · perdu=${gl.isContextLost()}`
}

export class ShaderError extends Error {
  readonly log: string
  constructor(message: string, log: string) {
    super(message)
    this.log = log
  }
}

export const FULLSCREEN_VERT = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

export class GL {
  readonly gl: WebGL2RenderingContext
  readonly maxTextureSize: number
  /** Filtrage linéaire des textures RGBA32F (nécessaire au rendu 32 bits). */
  readonly floatLinear: boolean
  private vao: WebGLVertexArrayObject
  private programs = new Map<string, Program>()
  private vert: WebGLShader

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    }) as WebGL2RenderingContext | null
    if (!gl) throw new Error('WebGL2 indisponible')
    if (!gl.getExtension('EXT_color_buffer_float')) throw new Error('EXT_color_buffer_float indisponible (rendu flottant impossible)')
    this.floatLinear = !!gl.getExtension('OES_texture_float_linear')
    this.gl = gl
    this.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    this.vao = gl.createVertexArray()!
    this.vert = this.compile(gl.VERTEX_SHADER, FULLSCREEN_VERT)
    gl.disable(gl.DEPTH_TEST)
    gl.disable(gl.BLEND)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.PACK_ALIGNMENT, 1)
  }

  private compile(type: number, src: string): WebGLShader {
    const gl = this.gl
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(sh) ?? ''
      gl.deleteShader(sh)
      throw new ShaderError(`Erreur de compilation GLSL :\n${log}`, log)
    }
    return sh
  }

  /** Programme plein écran pour un fragment shader complet (mis en cache par source). */
  program(fragSrc: string): Program {
    const cached = this.programs.get(fragSrc)
    if (cached) return cached
    const gl = this.gl
    const fs = this.compile(gl.FRAGMENT_SHADER, fragSrc)
    const p = gl.createProgram()!
    gl.attachShader(p, this.vert)
    gl.attachShader(p, fs)
    gl.linkProgram(p)
    gl.deleteShader(fs)
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(p) ?? ''
      throw new ShaderError(`Erreur d'édition de liens GLSL :\n${log}`, log)
    }
    const prog = new Program(gl, p)
    this.programs.set(fragSrc, prog)
    return prog
  }

  createTarget(width: number, height: number, format: TargetFormat = 'rgba16f', filter: 'linear' | 'nearest' = 'linear'): Target {
    const gl = this.gl
    if (width > this.maxTextureSize || height > this.maxTextureSize)
      throw new Error(`Image trop grande pour le GPU (${width}×${height}, max ${this.maxTextureSize})`)
    const tex = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, tex)
    const internal = format === 'rgba16f' ? gl.RGBA16F : format === 'rgba32f' ? gl.RGBA32F : gl.RGBA8
    gl.texStorage2D(gl.TEXTURE_2D, 1, internal, width, height)
    this.setFilter(gl.TEXTURE_2D, filter, 'clamp')
    const fbo = gl.createFramebuffer()!
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    if (status !== gl.FRAMEBUFFER_COMPLETE) throw new Error(`Framebuffer incomplet (${format}) : 0x${status.toString(16)}`)
    return { tex, fbo, width, height, format }
  }

  deleteTarget(t: Target): void {
    this.gl.deleteTexture(t.tex)
    this.gl.deleteFramebuffer(t.fbo)
  }

  setFilter(target: number, filter: 'linear' | 'nearest', wrap: 'clamp' | 'repeat' | 'mirror', mipmaps = false): void {
    const gl = this.gl
    const f = filter === 'nearest' ? gl.NEAREST : gl.LINEAR
    const min = mipmaps ? (filter === 'nearest' ? gl.NEAREST_MIPMAP_NEAREST : gl.LINEAR_MIPMAP_LINEAR) : f
    const w = wrap === 'repeat' ? gl.REPEAT : wrap === 'mirror' ? gl.MIRRORED_REPEAT : gl.CLAMP_TO_EDGE
    gl.texParameteri(target, gl.TEXTURE_MIN_FILTER, min)
    gl.texParameteri(target, gl.TEXTURE_MAG_FILTER, f)
    gl.texParameteri(target, gl.TEXTURE_WRAP_S, w)
    gl.texParameteri(target, gl.TEXTURE_WRAP_T, w)
    if (target === gl.TEXTURE_3D) gl.texParameteri(target, gl.TEXTURE_WRAP_R, w)
  }

  /**
   * Dessine un triangle plein écran dans `target` (null = canvas).
   * `viewport` optionnel : [x, y, w, h] en pixels de la cible.
   */
  draw(
    program: Program,
    target: Target | null,
    uniforms: Record<string, Uniform>,
    samplers: Record<string, SamplerBinding>,
    viewport?: [number, number, number, number],
  ): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, target ? target.fbo : null)
    if (viewport) gl.viewport(...viewport)
    else if (target) gl.viewport(0, 0, target.width, target.height)
    else gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight)
    gl.useProgram(program.handle)
    let unit = 0
    for (const [name, s] of Object.entries(samplers)) {
      if (!program.has(name)) continue
      gl.activeTexture(gl.TEXTURE0 + unit)
      gl.bindTexture(s.target ?? gl.TEXTURE_2D, s.tex)
      program.set(name, unit)
      unit++
    }
    for (const [name, v] of Object.entries(uniforms)) {
      if (!program.isSampler(name)) program.set(name, v)
    }
    gl.bindVertexArray(this.vao)
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    gl.bindVertexArray(null)
    // Délie les textures pour éviter les boucles de rétroaction au prochain draw.
    for (let i = 0; i < unit; i++) {
      gl.activeTexture(gl.TEXTURE0 + i)
      gl.bindTexture(gl.TEXTURE_2D, null)
      gl.bindTexture(gl.TEXTURE_3D, null)
    }
  }

  /** Lit une zone d'une cible flottante en RGBA float32 (ligne 0 = haut de l'image). */
  readFloat(t: Target, x = 0, y = 0, w = t.width, h = t.height, out?: Float32Array): Float32Array {
    const gl = this.gl
    const buf = out ?? new Float32Array(w * h * 4)
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo)
    gl.readPixels(x, y, w, h, gl.RGBA, gl.FLOAT, buf)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    return buf
  }
}

/** Pool de cibles réutilisables, par taille et format. */
export class TargetPool {
  private free = new Map<string, Target[]>()
  private live = new Set<Target>()
  private gl: GL
  constructor(gl: GL) {
    this.gl = gl
  }

  private key(w: number, h: number, f: TargetFormat, filter: string) {
    return `${w}x${h}:${f}:${filter}`
  }

  acquire(width: number, height: number, format: TargetFormat = 'rgba16f', filter: 'linear' | 'nearest' = 'linear'): Target {
    const k = this.key(width, height, format, filter)
    const list = this.free.get(k)
    const t = list?.pop() ?? Object.assign(this.gl.createTarget(width, height, format, filter), { filter })
    this.live.add(t)
    return t
  }

  release(t: Target | null | undefined): void {
    if (!t || t.persistent || !this.live.has(t)) return
    this.live.delete(t)
    const k = this.key(t.width, t.height, t.format, (t as Target & { filter?: string }).filter ?? 'linear')
    let list = this.free.get(k)
    if (!list) this.free.set(k, (list = []))
    list.push(t)
  }

  /** Libère la mémoire GPU des cibles inutilisées (changement de taille). */
  trim(): void {
    for (const list of this.free.values()) for (const t of list) this.gl.deleteTarget(t)
    this.free.clear()
  }

  get liveCount(): number {
    return this.live.size
  }
}
