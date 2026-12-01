// Texte : dessin de la boîte de texte (couverture r8) avec OffscreenCanvas,
// et uniforms de placement. La couleur est appliquée par le shader : l'animer
// ne redessine rien.

import type { PassContext, ResolvedParams, TextureContext, TextureData, UniformValue } from '../contract'
import { anchorIn, fontPx, layoutText, MAX_TEXTURE, referencePx, type Align, type Layout } from './layout'

const str = (v: unknown, d = '') => (typeof v === 'string' ? v : d)
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d)

/** Police CSS : graisse, italique, taille, famille (nettoyée). */
export function cssTextFont(p: ResolvedParams, px: number): string {
  const family = str(p.police, 'sans-serif').replace(/["';{}\\]/g, '').trim() || 'sans-serif'
  const weight = Math.round(num(Number(p.graisse), 500))
  return `${p.italique ? 'italic ' : ''}${weight} ${px}px "${family}", sans-serif`
}

/** Taille de dessin, réduite si la boîte dépasserait la taille maximale d'une texture. */
function drawSize(p: ResolvedParams, ctx: Pick<TextureContext, 'imageHeight'>): number {
  return referencePx(fontPx(num(p.taille, 6), ctx.imageHeight))
}

export function textKey(p: ResolvedParams, ctx: TextureContext): string {
  return [str(p.texte), cssTextFont(p, drawSize(p, ctx)), num(p.interligne, 1.2), num(p.espacement), str(p.alignement, 'centre')].join('\u0000')
}

type Ctx2D = OffscreenCanvasRenderingContext2D

function measurer(g: Ctx2D, spacingPx: number): (s: string) => number {
  if (!spacingPx) return (s) => g.measureText(s).width
  return (s) => {
    const chars = [...s]
    return chars.reduce((w, c) => w + g.measureText(c).width, 0) + spacingPx * Math.max(0, chars.length - 1)
  }
}

/** Mise en page courante (la même pour la texture et les uniforms). */
let memo: { key: string; layout: Layout; px: number; data: TextureData } | null = null

function build(p: ResolvedParams, ctx: TextureContext) {
  const key = textKey(p, ctx)
  if (memo?.key === key) return memo
  let px = drawSize(p, ctx)
  const align = str(p.alignement, 'centre') as Align
  const text = str(p.texte)
  const empty = () => ({ key, px, layout: layoutText('', px, 1, align, () => 1), data: { width: 1, height: 1, format: 'r8', data: new Uint8Array([0]), filter: 'linear', wrap: 'clamp' } as TextureData })
  if (!text.trim() || typeof OffscreenCanvas === 'undefined') return (memo = empty())
  const probe = new OffscreenCanvas(1, 1).getContext('2d')
  if (!probe) return (memo = empty())
  let layout: Layout
  for (;;) {
    probe.font = cssTextFont(p, px)
    layout = layoutText(text, px, num(p.interligne, 1.2), align, measurer(probe, num(p.espacement) * px))
    if ((layout.width <= MAX_TEXTURE && layout.height <= MAX_TEXTURE) || px <= 8) break
    px = Math.max(8, Math.floor(px * Math.min(MAX_TEXTURE / layout.width, MAX_TEXTURE / layout.height) * 0.98))
  }
  const w = Math.min(MAX_TEXTURE, layout.width)
  const h = Math.min(MAX_TEXTURE, layout.height)
  const g = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  if (!g) return (memo = empty())
  g.font = cssTextFont(p, px)
  g.fillStyle = '#fff'
  g.textBaseline = 'middle'
  const spacing = num(p.espacement) * px
  for (const line of layout.lines) {
    if (!spacing) {
      g.fillText(line.text, line.x, line.y)
      continue
    }
    let x = line.x
    for (const c of line.text) {
      g.fillText(c, x, line.y)
      x += g.measureText(c).width + spacing
    }
  }
  const rgba = g.getImageData(0, 0, w, h).data
  const cov = new Uint8Array(w * h)
  for (let i = 0; i < cov.length; i++) cov[i] = rgba[i * 4 + 3]
  return (memo = { key, px, layout, data: { width: w, height: h, format: 'r8', data: cov, filter: 'linear', wrap: 'clamp', mipmaps: true } })
}

export function buildTextTexture(p: ResolvedParams, ctx: TextureContext): TextureData {
  return build(p, ctx).data
}

/** Uniforms : boîte et ancre en px image, rotation. */
export function textUniforms(p: ResolvedParams, ctx: PassContext): Record<string, UniformValue> {
  const m = build(p, ctx)
  const scale = fontPx(num(p.taille, 6), ctx.imageHeight) / m.px
  const [ax, ay] = anchorIn(m.layout, str(p.alignement, 'centre') as Align)
  return {
    u_box: [m.data.width * scale, m.data.height * scale],
    u_anchor: [ax * scale, ay * scale],
    u_rot: (num(p.rotation) * Math.PI) / 180,
  }
}
