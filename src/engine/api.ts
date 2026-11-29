// Façade publique du moteur, sans type GL. C'est le seul fichier du moteur que
// l'UI peut importer (et seulement pour les types).

import type { PixelFrame, SourceFrame } from '../lib/frame'

export interface RenderStats {
  /** Durée du dernier rendu du graphe (ms, côté CPU). */
  graphMs: number
  /** Taille de rendu de l'aperçu. */
  width: number
  height: number
  /** Taille pleine résolution de l'image rendue (0 sans rien à rendre) : le canevas fixe s'il y en a un, sinon le premier calque média. */
  fullWidth: number
  fullHeight: number
  /** Taille pleine résolution du premier calque média (= fullWidth / fullHeight sans canevas). */
  mediaWidth: number
  mediaHeight: number
  /** Taille pleine résolution de chaque calque média dont la trame est arrivée (par identifiant de calque). */
  mediaSizes: Readonly<Record<string, [number, number]>>
  /** Calculs asynchrones en cours (passes CPU). */
  busy: boolean
}

export interface RenderFrameOptions {
  time: number
  /** Trame de chaque calque média (MediaManager.openReader). */
  frames: ReadonlyMap<string, SourceFrame>
  /** u8 / u16 : sRGB encodé, borné. f32 : linéaire, non borné vers le haut. */
  encoding: 'u8' | 'u16' | 'f32'
  /** Précision du calcul : 'half' (défaut) ou 'float' (défaut pour f32). */
  precision?: 'half' | 'float'
  /** Projet à canevas fixe : côté long maximal du rendu (sinon la taille de la trame du premier média). */
  maxSize?: number
  /** Rend seulement l'entrée de ce calque (tout ce qui est en dessous), pour une analyse. */
  stopBefore?: string
}

export interface RendererApi {
  /** Prend possession du canvas du viewer (crée le contexte WebGL2). */
  attach(canvas: HTMLCanvasElement): void
  detach(): void
  /** Erreurs de rendu par calque (GLSL, effet inconnu, op CPU). */
  layerErrors(): ReadonlyMap<string, string>
  stats(): RenderStats
  /** Notifié après chaque rendu (stats, erreurs). */
  subscribe(fn: () => void): () => void
  /**
   * Rend une trame pleine résolution hors écran et la lit : sRGB encodée
   * (u8 avec tramage, u16) ou linéaire flottante (f32). Attend les passes CPU.
   */
  renderFrame(opts: RenderFrameOptions): Promise<PixelFrame>
}
