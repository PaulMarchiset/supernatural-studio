// Trames de pixels et format binaire "CFX1" partagé avec Rust
// (voir src-tauri/src/io/frame.rs). Fonctions pures, sans dépendance.

export type PixelDType = 'u8' | 'u16' | 'f16' | 'f32'
export type PixelColorSpace = 'linear' | 'srgb'
/** rgba : entrelacé. yuv420p : plans Y, U, V (u8, plage limitée), vidéo. */
export type PixelLayout = 'rgba' | 'yuv420p'

/** Image RGBA entrelacée, ligne 0 = haut de l'image. */
export interface PixelFrame {
  width: number
  height: number
  dtype: PixelDType
  colorSpace: PixelColorSpace
  /** u8 → Uint8Array, u16/f16 → Uint16Array (bits), f32 → Float32Array. */
  data: Uint8Array | Uint16Array | Float32Array
  /** Absent = rgba. En yuv420p, la matrice est dans `meta.matrix` (bt709, bt601, bt2020). */
  layout?: PixelLayout
  meta?: Record<string, unknown>
}

/** Taille des plans de chrominance 4:2:0. */
export function chromaSize(width: number, height: number): [number, number] {
  return [Math.ceil(width / 2), Math.ceil(height / 2)]
}

/** Nombre d'éléments de `data`. */
export function frameElementCount(f: Pick<PixelFrame, 'width' | 'height' | 'layout'>): number {
  if (f.layout === 'yuv420p') {
    const [cw, ch] = chromaSize(f.width, f.height)
    return f.width * f.height + 2 * cw * ch
  }
  return f.width * f.height * 4
}

/** Image source prête pour le moteur (aperçu ou pleine résolution). */
export interface SourceFrame {
  /** Change quand le contenu change (chemin + réglages + trame + taille). */
  key: string
  frame: PixelFrame
  /** Taille pleine résolution de la source (pour pxScale et la vue). */
  fullWidth: number
  fullHeight: number
}

const MAGIC = [0x43, 0x46, 0x58, 0x31] // "CFX1"

export function unpackFrame(buffer: ArrayBuffer): PixelFrame {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < 8 || MAGIC.some((m, i) => bytes[i] !== m)) throw new Error('trame binaire invalide')
  const n = new DataView(buffer).getUint32(4, true)
  const header = JSON.parse(new TextDecoder().decode(bytes.subarray(8, 8 + n)))
  const start = 8 + n + ((8 - ((8 + n) % 8)) % 8)
  const layout: PixelLayout = header.layout === 'yuv420p' ? 'yuv420p' : 'rgba'
  const count = frameElementCount({ width: header.width, height: header.height, layout })
  let data: PixelFrame['data']
  switch (header.dtype as PixelDType) {
    case 'u8':
      data = new Uint8Array(buffer, start, count)
      break
    case 'u16':
    case 'f16':
      data = new Uint16Array(buffer, start, count)
      break
    case 'f32':
      data = new Float32Array(buffer, start, count)
      break
    default:
      throw new Error(`dtype inconnu : ${header.dtype}`)
  }
  return {
    width: header.width,
    height: header.height,
    dtype: header.dtype,
    colorSpace: header.colorSpace,
    data,
    ...(layout === 'yuv420p' ? { layout } : {}),
    meta: header.meta ?? undefined,
  }
}

export function packFrame(frame: PixelFrame, meta?: unknown): Uint8Array {
  const header = {
    width: frame.width,
    height: frame.height,
    channels: 4,
    dtype: frame.dtype,
    colorSpace: frame.colorSpace,
    layout: frame.layout ?? 'rgba',
    meta: meta ?? frame.meta ?? null,
  }
  const json = new TextEncoder().encode(JSON.stringify(header))
  const head = 8 + json.length
  const pad = (8 - (head % 8)) % 8
  const payload = new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength)
  const out = new Uint8Array(head + pad + payload.length)
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(4, json.length, true)
  out.set(json, 8)
  out.set(payload, head + pad)
  return out
}

// --- float16 ---------------------------------------------------------------

const f32 = new Float32Array(1)
const u32 = new Uint32Array(f32.buffer)

export function floatToHalf(v: number): number {
  f32[0] = v
  const x = u32[0]
  const sign = (x >>> 16) & 0x8000
  let exp = ((x >>> 23) & 0xff) - 127 + 15
  let mant = x & 0x7fffff
  if (exp >= 31) return sign | (((x >>> 23) & 0xff) === 0xff && mant ? 0x7e00 : 0x7c00)
  if (exp <= 0) {
    if (exp < -10) return sign
    mant = (mant | 0x800000) >> (1 - exp)
    return sign | ((mant + 0x1000) >> 13)
  }
  const h = sign | (exp << 10) | (mant >> 13)
  return mant & 0x1000 ? h + 1 : h
}

export function halfToFloat(h: number): number {
  const s = h & 0x8000 ? -1 : 1
  const e = (h >> 10) & 0x1f
  const m = h & 0x3ff
  if (e === 0) return s * 2 ** -14 * (m / 1024)
  if (e === 31) return m ? Number.NaN : s * Number.POSITIVE_INFINITY
  return s * 2 ** (e - 15) * (1 + m / 1024)
}

export function frameByteSize(frame: Pick<PixelFrame, 'width' | 'height' | 'dtype' | 'layout'>): number {
  const b = frame.dtype === 'u8' ? 1 : frame.dtype === 'f32' ? 4 : 2
  return frameElementCount(frame) * b
}
