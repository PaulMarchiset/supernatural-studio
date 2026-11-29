// Logique pure de la Mosaïque : découpage de l'image en tuiles.

/** Côté maximal de la grille (colonnes ou lignes). */
export const MAX_TILES = 1024

/**
 * Colonnes et lignes de la grille, calculées sur l'image pleine résolution
 * (même grille en aperçu et à l'export). Les tuiles remplissent exactement
 * l'image et restent presque carrées.
 * - `count` : `tiles` colonnes, lignes au prorata ;
 * - `size`  : tuiles d'environ `tileSize` px.
 */
export function tileGrid(imageWidth: number, imageHeight: number, mode: string, tiles: number, tileSize: number): [number, number] {
  const w = Math.max(1, imageWidth)
  const h = Math.max(1, imageHeight)
  const clampN = (n: number) => Math.min(MAX_TILES, Math.max(1, Math.round(n) || 1))
  if (mode === 'size') {
    const s = Math.max(1, tileSize)
    return [clampN(w / s), clampN(h / s)]
  }
  const cols = clampN(tiles)
  return [cols, clampN((h / w) * cols)]
}
