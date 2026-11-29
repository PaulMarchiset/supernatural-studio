// Correspondance temps du projet → trame d'un fichier vidéo, et choix de la
// lecture (garder, lire la suivante, sauter, repositionner). Fonctions pures,
// partagées par l'aperçu et les lecteurs d'export / d'analyse.

/** Au-delà de cet écart, repositionner coûte moins que décoder et jeter (cf. video.rs). */
export const MAX_SKIP = 300

/** Trames du fichier avant le temps 0 du projet (début de la découpe). */
export function startOffset(start: number, fps: number): number {
  return Math.round(Math.max(0, start) * fps)
}

/**
 * Trame du fichier affichée au temps `time` (s) du projet : début de la
 * découpe + temps, bornée au fichier (la dernière image reste après la fin).
 */
export function videoFrameIndex(time: number, fps: number, start: number, frameCount: number): number {
  return Math.max(0, Math.min(Math.max(1, frameCount) - 1, Math.round(time * fps) + startOffset(start, fps)))
}

export type ReadStep =
  /** Trame déjà livrée : la garder. */
  | { kind: 'keep' }
  /** Lire la trame suivante du flux (`skipTo` : jeter côté Rust jusqu'à cette trame). */
  | { kind: 'next'; skipTo?: number }
  /** Repositionner le décodeur sur la trame voulue. */
  | { kind: 'seek' }

/**
 * Comment obtenir la trame `want` d'un décodeur dont la prochaine trame est
 * `nextIndex` (-1 : non positionné) et la dernière livrée `shownIndex`.
 */
export function planRead(want: number, nextIndex: number, shownIndex: number, maxSkip = MAX_SKIP): ReadStep {
  if (want === shownIndex) return { kind: 'keep' }
  const ahead = want - nextIndex
  if (nextIndex < 0 || ahead < 0 || ahead > maxSkip) return { kind: 'seek' }
  return ahead > 0 ? { kind: 'next', skipTo: want } : { kind: 'next' }
}
