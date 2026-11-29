// Téléversement de textures : trames source, textures d'effets, assets,
// dégradés (LUT) et masques (vectoriels rastérisés ou raster).

import { hexToLinear } from '../lib/color'
import { chromaSize, type PixelFrame } from '../lib/frame'
import { bytesFromBase64 } from '../lib/util'
import { curveLut } from '../document/curve'
import type { GradientStop } from '../document/params'
import type { Mask, RasterAsset } from '../document/types'
import type { TextureData, TextureFormat } from '../effects/contract'
import { type GL, type Program, type Target } from './gl'
import { COPY_FRAG, YUV_COEFS, YUV_FRAG } from './shaders'

export interface Tex {
  tex: WebGLTexture
  target: number
  width: number
  height: number
}

function formatInfo(gl: WebGL2RenderingContext, f: TextureFormat, data: ArrayBufferView) {
  const isF32 = data instanceof Float32Array
  switch (f) {
    case 'r8':
      return { internal: gl.R8, format: gl.RED, type: gl.UNSIGNED_BYTE }
    case 'rg8':
      return { internal: gl.RG8, format: gl.RG, type: gl.UNSIGNED_BYTE }
    case 'rgba8':
      return { internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }
    case 'r16f':
      return { internal: gl.R16F, format: gl.RED, type: isF32 ? gl.FLOAT : gl.HALF_FLOAT }
    case 'rg16f':
      return { internal: gl.RG16F, format: gl.RG, type: isF32 ? gl.FLOAT : gl.HALF_FLOAT }
    case 'rgba16f':
      return { internal: gl.RGBA16F, format: gl.RGBA, type: isF32 ? gl.FLOAT : gl.HALF_FLOAT }
    case 'r32f':
      return { internal: gl.R32F, format: gl.RED, type: gl.FLOAT }
    case 'rg32f':
      return { internal: gl.RG32F, format: gl.RG, type: gl.FLOAT }
    case 'rgba32f':
      return { internal: gl.RGBA32F, format: gl.RGBA, type: gl.FLOAT }
  }
}

export function uploadTextureData(g: GL, d: TextureData): Tex {
  const gl = g.gl
  const tex = gl.createTexture()!
  const { internal, format, type } = formatInfo(gl, d.format, d.data)
  const is3d = (d.depth ?? 0) > 0
  const target = is3d ? gl.TEXTURE_3D : gl.TEXTURE_2D
  gl.bindTexture(target, tex)
  if (is3d) gl.texImage3D(target, 0, internal, d.width, d.height, d.depth!, 0, format, type, d.data)
  else gl.texImage2D(target, 0, internal, d.width, d.height, 0, format, type, d.data)
  g.setFilter(target, d.filter ?? 'linear', d.wrap ?? 'clamp', d.mipmaps)
  if (d.mipmaps) gl.generateMipmap(target)
  gl.bindTexture(target, null)
  return { tex, target, width: d.width, height: d.height }
}

export function deleteTex(g: GL, t: Tex): void {
  g.gl.deleteTexture(t.tex)
}

/** Écrit une trame source dans une cible flottante linéaire (RGBA16F ou RGBA32F). */
export function uploadFrameToTarget(g: GL, frame: PixelFrame, target: Target, copy: Program): void {
  const gl = g.gl
  if (frame.layout === 'yuv420p') return uploadYuv420(g, frame, target)
  if (frame.dtype === 'f16' || frame.dtype === 'f32') {
    if (frame.colorSpace !== 'linear') throw new Error('trame flottante sRGB non prise en charge')
    if (frame.dtype === 'f16' && target.format === 'rgba32f') {
      // RGBA32F n'accepte pas HALF_FLOAT : passage par une texture RGBA16F.
      const tmp = gl.createTexture()!
      gl.bindTexture(gl.TEXTURE_2D, tmp)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, frame.width, frame.height, 0, gl.RGBA, gl.HALF_FLOAT, frame.data)
      g.setFilter(gl.TEXTURE_2D, 'nearest', 'clamp')
      gl.bindTexture(gl.TEXTURE_2D, null)
      g.draw(copy, target, {}, { u_tex: { tex: tmp } })
      gl.deleteTexture(tmp)
      return
    }
    gl.bindTexture(gl.TEXTURE_2D, target.tex)
    gl.texSubImage2D(
      gl.TEXTURE_2D,
      0,
      0,
      0,
      frame.width,
      frame.height,
      gl.RGBA,
      frame.dtype === 'f16' ? gl.HALF_FLOAT : gl.FLOAT,
      frame.data,
    )
    gl.bindTexture(gl.TEXTURE_2D, null)
    return
  }
  // Entiers : texture temporaire puis copie (SRGB8_ALPHA8 → linéaire par le matériel).
  const tmp = gl.createTexture()!
  gl.bindTexture(gl.TEXTURE_2D, tmp)
  if (frame.dtype === 'u8') {
    const internal = frame.colorSpace === 'srgb' ? gl.SRGB8_ALPHA8 : gl.RGBA8
    gl.texImage2D(gl.TEXTURE_2D, 0, internal, frame.width, frame.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, frame.data)
  } else {
    // u16 : converti en float (pas de format normalisé 16 bits en WebGL2).
    const src = frame.data as Uint16Array
    const f = new Float32Array(src.length)
    const srgb = frame.colorSpace === 'srgb'
    for (let i = 0; i < src.length; i++) {
      const v = src[i] / 65535
      f[i] = srgb && i % 4 !== 3 ? (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4) : v
    }
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, frame.width, frame.height, 0, gl.RGBA, gl.FLOAT, f)
  }
  g.setFilter(gl.TEXTURE_2D, 'nearest', 'clamp')
  gl.bindTexture(gl.TEXTURE_2D, null)
  g.draw(copy, target, {}, { u_tex: { tex: tmp } })
  gl.deleteTexture(tmp)
}

/** Trame vidéo 4:2:0 : trois plans R8, conversion en RGB linéaire par le GPU. */
function uploadYuv420(g: GL, frame: PixelFrame, target: Target): void {
  const gl = g.gl
  const { width: w, height: h } = frame
  const [cw, ch] = chromaSize(w, h)
  const data = frame.data as Uint8Array
  const planes: [number, number, number][] = [
    [0, w, h],
    [w * h, cw, ch],
    [w * h + cw * ch, cw, ch],
  ]
  const texs = planes.map(([offset, pw, ph]) => {
    const t = gl.createTexture()!
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, pw, ph, 0, gl.RED, gl.UNSIGNED_BYTE, data.subarray(offset, offset + pw * ph))
    // Chrominance interpolée (sur-échantillonnage 4:2:0 → 4:4:4).
    g.setFilter(gl.TEXTURE_2D, 'linear', 'clamp')
    return t
  })
  gl.bindTexture(gl.TEXTURE_2D, null)
  const matrix = typeof frame.meta?.matrix === 'string' ? frame.meta.matrix : 'bt709'
  g.draw(
    g.program(YUV_FRAG),
    target,
    { u_coef: YUV_COEFS[matrix] ?? YUV_COEFS.bt709 },
    { u_y: { tex: texs[0] }, u_u: { tex: texs[1] }, u_v: { tex: texs[2] } },
  )
  for (const t of texs) gl.deleteTexture(t)
}

export function copyProgram(g: GL): Program {
  return g.program(COPY_FRAG)
}

// --- Caches ------------------------------------------------------------------

/** Textures 1×1 constantes. */
export function solidTex(g: GL, rgba: [number, number, number, number]): Tex {
  return uploadTextureData(g, { width: 1, height: 1, format: 'rgba8', data: new Uint8Array(rgba.map((v) => v * 255)), filter: 'nearest' })
}

/** LUT 256×1 linéaire d'un dégradé (interpolé en linéaire entre les arrêts). */
export function gradientData(stops: GradientStop[]): TextureData {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos)
  const n = 256
  const data = new Float32Array(n * 4)
  const lin = sorted.map((s) => ({ pos: s.pos, c: hexToLinear(s.color) }))
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    let c: number[] = lin.length ? lin[0].c : [0, 0, 0]
    if (lin.length && t >= lin[lin.length - 1].pos) c = lin[lin.length - 1].c
    else
      for (let k = 0; k < lin.length - 1; k++) {
        const a = lin[k]
        const b = lin[k + 1]
        if (t >= a.pos && t <= b.pos) {
          const u = b.pos === a.pos ? 0 : (t - a.pos) / (b.pos - a.pos)
          c = a.c.map((v, j) => v + (b.c[j] - v) * u)
          break
        }
      }
    data.set([c[0], c[1], c[2], 1], i * 4)
  }
  return { width: n, height: 1, format: 'rgba32f', data, filter: 'linear' }
}

/** Table 256×1 d'une courbe de tons (canal r) : échantillonner en vec2((x·255 + 0.5) / 256, 0.5). */
export function curveData(points: unknown): TextureData {
  return { width: 256, height: 1, format: 'r16f', data: curveLut(points, 256), filter: 'linear' }
}

export function assetData(a: RasterAsset): TextureData {
  const bytes = bytesFromBase64(a.data)
  const fmt = (['r', 'rg', '', 'rgba'][a.channels - 1] + (a.format === 'u8' ? '8' : a.format)) as TextureFormat
  const data =
    a.format === 'u8'
      ? bytes
      : a.format === 'f16'
        ? new Uint16Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 2)
        : new Float32Array(bytes.buffer, bytes.byteOffset, bytes.byteLength / 4)
  return { width: a.width, height: a.height, format: fmt, data, filter: 'linear' }
}

/** Rastérise un masque vectoriel à la taille de rendu (canal r). */
export function rasterizeVectorMask(mask: Extract<Mask, { kind: 'vector' }>, width: number, height: number, pxScale: number): TextureData {
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = '#fff'
  if (mask.feather > 0) ctx.filter = `blur(${Math.max(0.01, mask.feather * pxScale)}px)`
  for (const s of mask.shapes) {
    ctx.beginPath()
    if (s.type === 'rect') ctx.rect(s.x * width, s.y * height, s.w * width, s.h * height)
    else if (s.type === 'ellipse') ctx.ellipse(s.cx * width, s.cy * height, s.rx * width, s.ry * height, 0, 0, Math.PI * 2)
    else
      s.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x * width, y * height) : ctx.lineTo(x * width, y * height)))
    ctx.closePath()
    ctx.fill()
  }
  const img = ctx.getImageData(0, 0, width, height).data
  const r = new Uint8Array(width * height)
  for (let i = 0; i < r.length; i++) r[i] = img[i * 4]
  return { width, height, format: 'r8', data: r, filter: 'linear' }
}

/**
 * Cache de textures par clé, avec génération (les entrées non utilisées
 * pendant un rendu complet sont libérées).
 */
export class TexCache {
  private map = new Map<string, { tex: Tex; used: number }>()
  private gen = 0
  private g: GL
  constructor(g: GL) {
    this.g = g
  }

  get(key: string, build: () => TextureData): Tex {
    const hit = this.map.get(key)
    if (hit) {
      hit.used = this.gen
      return hit.tex
    }
    const tex = uploadTextureData(this.g, build())
    this.map.set(key, { tex, used: this.gen })
    return tex
  }

  peek(key: string): Tex | undefined {
    const hit = this.map.get(key)
    if (hit) hit.used = this.gen
    return hit?.tex
  }

  set(key: string, data: TextureData): Tex {
    const old = this.map.get(key)
    if (old) deleteTex(this.g, old.tex)
    const tex = uploadTextureData(this.g, data)
    this.map.set(key, { tex, used: this.gen })
    return tex
  }

  /** À appeler après chaque rendu complet : supprime ce qui n'a pas servi depuis `keep` rendus. */
  sweep(keep = 2): void {
    this.gen++
    for (const [k, v] of this.map) {
      if (this.gen - v.used > keep) {
        deleteTex(this.g, v.tex)
        this.map.delete(k)
      }
    }
  }
}
