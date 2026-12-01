// Crédit incrusté à l'export : le texte des crédits écrit en blanc discret en
// bas de l'image (à gauche, au centre ou à droite), comme une signature.
// Le masque du texte est dessiné une fois (canvas 2D), puis mélangé à chaque
// trame exportée, quel que soit son format de pixels.

import type { PixelFrame } from '../lib/frame'

export type CreditPlace = 'left' | 'center' | 'right'

/** Couverture du texte (0..1) dans le rectangle x, y, w, h de l'image. */
export interface CreditMask {
  x: number
  y: number
  w: number
  h: number
  alpha: Float32Array
}

/** Opacité du texte incrusté. */
export const CREDIT_OPACITY = 0.8

/** Taille du texte (px) : 2,4 % du petit côté, au moins 10 px. */
export function creditFontSize(width: number, height: number): number {
  return Math.max(10, Math.round(Math.min(width, height) * 0.024))
}

/** Police CSS des crédits : famille choisie (nettoyée), sinon celle de l'app. */
export function creditFont(size: number, family?: string): string {
  const fam = (family ?? '').replace(/["';{}\\]/g, '').trim()
  return `500 ${size}px ${fam ? `"${fam}", ` : ''}'Inter Tight Variable', 'Segoe UI', system-ui, sans-serif`
}

/** Dessine le texte et renvoie sa couverture (null : rien à incruster ou pas de canvas). */
export function creditMask(text: string, width: number, height: number, place: CreditPlace, family?: string): CreditMask | null {
  const t = text.trim()
  if (!t || width < 16 || height < 16) return null
  const size = creditFontSize(width, height)
  const margin = Math.round(size * 1.4)
  const font = creditFont(size, family)
  const probe = makeContext(1, 1)
  if (!probe) return null
  probe.font = font
  const textW = Math.ceil(probe.measureText(t).width)
  const w = Math.min(width, textW + 4)
  const h = Math.min(height, Math.ceil(size * 1.4))
  const x = place === 'left' ? margin : place === 'right' ? width - margin - w : Math.round((width - w) / 2)
  const y = height - margin - h
  const box = { x: Math.max(0, Math.min(width - w, x)), y: Math.max(0, y), w, h }
  const ctx = makeContext(w, h)
  if (!ctx) return null
  ctx.font = font
  ctx.fillStyle = '#fff'
  ctx.textBaseline = 'middle'
  ctx.fillText(t, 2, h / 2)
  const rgba = ctx.getImageData(0, 0, w, h).data
  const alpha = new Float32Array(w * h)
  for (let i = 0; i < alpha.length; i++) alpha[i] = rgba[i * 4 + 3] / 255
  return { ...box, alpha }
}

type Ctx2D = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

function makeContext(w: number, h: number): Ctx2D | null {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h).getContext('2d')
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c.getContext('2d')
}

/**
 * Mélange le texte (blanc, `opacity`) dans une trame RGBA u8 / u16 (sRGB) ou
 * f32 (linéaire). Les autres formats sont laissés tels quels. Modifie `frame`.
 */
export function applyCreditMask(frame: PixelFrame, mask: CreditMask, opacity = CREDIT_OPACITY): void {
  if (frame.layout && frame.layout !== 'rgba') return
  const white = frame.dtype === 'u8' ? 255 : frame.dtype === 'u16' ? 65535 : frame.dtype === 'f32' ? 1 : 0
  if (!white) return
  const data = frame.data
  const x1 = Math.min(frame.width, mask.x + mask.w)
  const y1 = Math.min(frame.height, mask.y + mask.h)
  for (let y = Math.max(0, mask.y); y < y1; y++) {
    for (let x = Math.max(0, mask.x); x < x1; x++) {
      const a = mask.alpha[(y - mask.y) * mask.w + (x - mask.x)] * opacity
      if (a <= 0) continue
      const i = (y * frame.width + x) * 4
      for (let c = 0; c < 3; c++) data[i + c] = data[i + c] + (white - data[i + c]) * a
      data[i + 3] = Math.max(data[i + 3], white * a)
    }
  }
}
