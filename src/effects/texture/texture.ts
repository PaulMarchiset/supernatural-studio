// Calculs purs de l'effet Texture (testés) : grain et relief restent fidèles
// entre l'aperçu réduit et l'export pleine résolution.

/**
 * Grain : en aperçu, un pixel affiché couvre (1 / (taille·pxScale))² grains
 * indépendants ; leur moyenne a un écart-type réduit d'autant. On dessine
 * donc le grain au pixel de rendu avec une amplitude réduite, ce qui donne le
 * même aspect que l'export vu à la même échelle.
 */
export function grainCell(sizePx: number, pxScale: number): { cell: number; amplitude: number } {
  const rendered = Math.max(1e-3, sizePx * pxScale)
  return rendered >= 1 ? { cell: rendered, amplitude: 1 } : { cell: 1, amplitude: rendered }
}

/**
 * Relief (toile, papier) : un motif de moins de ~2 px de rendu crénèle ; il
 * s'estompe entre 1,5 et 3 px (aperçu très réduit), entièrement visible à l'export.
 */
export function reliefVisibility(scalePx: number, pxScale: number): number {
  const s = scalePx * pxScale
  const t = Math.min(1, Math.max(0, (s - 1.5) / 1.5))
  return t * t * (3 - 2 * t)
}
