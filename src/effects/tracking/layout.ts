// Logique pure de l'effet Suivi (côté TS).

/** Nombre de points renvoyés par l'op Rust `tracking.features` (largeur de sa sortie). */
export const MAX_POINTS = 256
/** Nombre maximal d'arcs dessinés (liste préparée par Rust). */
export const MAX_ARCS = 64
/** Lignes de la texture des points (voir src-tauri/src/cpu/ops/tracking_encode.rs). */
export const ROWS = 4
/** Âge « toujours visible » (photo). */
export const AGE_MAX = 2047
/** Grand côté de la grille d'analyse (px). */
export const ANALYSIS_LONG_SIDE = 768

/**
 * Taille de la grille d'analyse : ne dépend que de l'image pleine résolution,
 * donc les mêmes points sont détectés en aperçu et à l'export. Jamais plus
 * grande que l'image.
 */
export function analysisGrid(imageWidth: number, imageHeight: number, longSide: number = ANALYSIS_LONG_SIDE): [number, number] {
  const w = Math.max(1, imageWidth)
  const h = Math.max(1, imageHeight)
  const k = Math.min(1, longSide / Math.max(w, h))
  return [Math.max(8, Math.round(w * k)), Math.max(8, Math.round(h * k))]
}

/** Arguments de l'op Rust `tracking.features` (photo, ou vidéo non analysée). */
export function featureArgs(imageWidth: number, imageHeight: number, seed: number) {
  return { maxPoints: MAX_POINTS, imageWidth: Math.round(imageWidth), imageHeight: Math.round(imageHeight), seed: Math.max(0, Math.round(seed) || 0) }
}

/** Résultat d'analyse utilisable, ou null. */
export interface TrackInfo {
  file: string
  fps: number
}

export function trackInfo(v: unknown): TrackInfo | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  return typeof o.file === 'string' && o.file && typeof o.fps === 'number' && o.fps > 0 ? { file: o.file, fps: o.fps } : null
}

/** Arguments de l'op Rust `tracking.tracks` (vidéo analysée) au temps `time`. */
export function trackArgs(info: TrackInfo, time: number, imageWidth: number, imageHeight: number, seed: number) {
  return { file: info.file, fps: info.fps, time, ...featureArgs(imageWidth, imageHeight, seed) }
}

/** Constantes GLSL de taille (mêmes valeurs que ci-dessus). */
export function glslLayoutConstants(): string {
  return `const int MAXP = ${MAX_POINTS};\nconst int MAX_ARCS = ${MAX_ARCS};\nconst int ROWS = ${ROWS};\nconst float AGE_MAX = ${AGE_MAX}.0;\n`
}
