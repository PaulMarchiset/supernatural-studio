// Échantillonnage des flous directionnels (le gaussien est dans shaderlib/pyramid.ts).

export interface DirectionalTaps {
  /** Échantillons par itération (≤ 16). */
  taps: number
  /** Pas de chaque itération, en fraction de l'étendue totale. */
  steps: [number, number]
}

/**
 * Flou directionnel (mouvement, zoom, rotation) en deux itérations : N
 * échantillons au pas 1/N, puis N au pas 1/N² → boîte de N² échantillons,
 * assez pour que `travelPx` (déplacement maximal en px) ne laisse pas de trous.
 */
export function directionalTaps(travelPx: number): DirectionalTaps {
  const taps = Math.max(1, Math.min(16, Math.ceil(Math.sqrt(Math.max(0, travelPx)))))
  return { taps, steps: [1 / taps, 1 / (taps * taps)] }
}
