// Fenêtre visible de la timeline (zoom / défilement). Pur.
// `null` = toute la durée ; sinon [start, end] en secondes, toujours ramené
// dans [0, durée] et d'au moins `minSpan`.

export interface TimeView {
  start: number
  end: number
}

/** Portée minimale : 8 trames (au plus la durée). */
export function minSpan(duration: number, fps: number): number {
  return Math.min(duration, Math.max(8 / Math.max(fps, 1), 1e-3))
}

/** Fenêtre effective [début, fin] (toute la durée si pas de zoom). */
export function visibleRange(view: TimeView | null, duration: number, fps: number): [number, number] {
  if (!view || duration <= 0) return [0, Math.max(duration, 1e-6)]
  const span = Math.min(duration, Math.max(minSpan(duration, fps), view.end - view.start))
  const start = Math.min(Math.max(0, view.start), duration - span)
  return [start, start + span]
}

/** Fenêtre normalisée : null quand elle couvre toute la durée. */
function normalize(start: number, span: number, duration: number): TimeView | null {
  if (span >= duration - 1e-9) return null
  const s = Math.min(Math.max(0, start), duration - span)
  return { start: s, end: s + span }
}

/**
 * Zoom d'un facteur (> 1 : avant) autour de l'instant `anchor`, qui garde sa
 * place à l'écran.
 */
export function zoomView(view: TimeView | null, duration: number, fps: number, factor: number, anchor: number): TimeView | null {
  const [a, b] = visibleRange(view, duration, fps)
  const span = Math.min(duration, Math.max(minSpan(duration, fps), (b - a) / factor))
  const f = b > a ? (anchor - a) / (b - a) : 0.5
  return normalize(anchor - f * span, span, duration)
}

/** Défile de `dt` secondes. */
export function panView(view: TimeView | null, duration: number, fps: number, dt: number): TimeView | null {
  if (!view) return null
  const [a, b] = visibleRange(view, duration, fps)
  return normalize(a + dt, b - a, duration)
}

/** Fenêtre déplacée juste ce qu'il faut pour montrer `t` (lecture qui sort de la fenêtre). */
export function revealTime(view: TimeView | null, duration: number, fps: number, t: number): TimeView | null {
  if (!view) return null
  const [a, b] = visibleRange(view, duration, fps)
  if (t >= a && t <= b) return view
  const span = b - a
  // Page suivante (ou précédente) : l'instant arrive au bord gauche, ou au droit en reculant.
  return normalize(t > b ? t : t - span, span, duration)
}

/** Position (0..1) de `t` dans la fenêtre. */
export function toFraction(t: number, range: [number, number]): number {
  return (t - range[0]) / Math.max(range[1] - range[0], 1e-9)
}

/**
 * Fenêtre de la barre de temps en trames [f0, f1] (f1 > f0), calée sur les
 * trames : le curseur de lecture, le remplissage et les images-clés s'y alignent.
 */
export function frameWindow(view: TimeView | null, duration: number, fps: number): [number, number] {
  const last = Math.max(1, Math.round(duration * fps)) - 1
  if (last <= 0) return [0, 1]
  const [a, b] = visibleRange(view, duration, fps)
  const f0 = Math.min(Math.max(0, Math.floor(a * fps + 1e-6)), last - 1)
  const f1 = Math.max(f0 + 1, Math.min(last, Math.ceil(b * fps - 1e-6)))
  return [f0, f1]
}
