// Texte : mise en page pure (testée), indépendante du canvas.
// La taille est en % de la hauteur de l'image : le même réglage donne le même
// rendu en aperçu et à l'export. La texture est dessinée à une taille de
// référence arrondie (quart d'octave au-dessus) puis réduite par le shader :
// animer la taille ne redessine pas le texte à chaque image.

export const MAX_TEXTURE = 4096

/** Taille du texte en px image. */
export function fontPx(taille: number, imageHeight: number): number {
  return Math.max(1, (taille / 100) * imageHeight)
}

/** Taille de dessin : le palier d'un quart d'octave au-dessus de `px` (≤ 1024). */
export function referencePx(px: number): number {
  const step = Math.pow(2, Math.ceil(Math.log2(Math.max(px, 4)) * 4) / 4)
  return Math.min(1024, Math.round(step))
}

export type Align = 'gauche' | 'centre' | 'droite'

export interface Layout {
  /** Taille de la boîte (px de dessin), marges comprises. */
  width: number
  height: number
  pad: number
  lineHeight: number
  /** Abscisse de départ de chaque ligne (px de dessin). */
  lines: { text: string; x: number; y: number; width: number }[]
}

/**
 * Lignes alignées dans une boîte. `measure(texte)` : largeur à la taille de
 * dessin `px`, espacement des lettres `spacing` (em) compris.
 */
export function layoutText(text: string, px: number, lineHeight: number, align: Align, measure: (s: string) => number): Layout {
  const rows = text.split(/\r?\n/)
  const widths = rows.map((r) => measure(r))
  const pad = Math.ceil(px * 0.3)
  const lh = px * Math.max(0.5, lineHeight)
  const inner = Math.max(1, ...widths)
  const width = Math.ceil(inner + 2 * pad)
  const height = Math.ceil(lh * rows.length + 2 * pad)
  const lines = rows.map((r, i) => {
    const w = widths[i]
    const x = pad + (align === 'gauche' ? 0 : align === 'droite' ? inner - w : (inner - w) / 2)
    return { text: r, x, y: pad + lh * (i + 0.5), width: w }
  })
  return { width, height, pad, lineHeight: lh, lines }
}

/** Point d'ancrage dans la boîte (px de dessin) : bord gauche / milieu / bord droit, au milieu vertical. */
export function anchorIn(layout: Layout, align: Align): [number, number] {
  const inner = layout.width - 2 * layout.pad
  const x = layout.pad + (align === 'gauche' ? 0 : align === 'droite' ? inner : inner / 2)
  return [x, layout.height / 2]
}
