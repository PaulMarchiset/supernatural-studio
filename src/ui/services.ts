// Ports dont l'UI a besoin, fournis par src/app (composition). L'UI lit et
// écrit le document ; elle ne touche jamais au GL (le viewer confie juste son
// canvas au renderer).

import { createContext, useContext, useSyncExternalStore } from 'react'

import type { DocumentStore } from '../document/store'
import type { SessionState, SessionStore } from '../document/session'
import type { Canvas, Project } from '../document/types'
import type { RendererApi } from '../engine/api'
import type { AnalysisInfo } from '../effects/contract'
import type { EffectRegistry } from '../effects/registry'
import type { Platform } from '../platform/types'
import type { ToolRegistry } from '../tools/registry'

export type ExportKind = 'png' | 'tiff' | 'h264' | 'prores'

export interface ExportOptions {
  /** TIFF : 16 bits sRGB, ou 32 bits flottant linéaire (calcul en 32 bits). */
  depth: 16 | 32
  /** Images : résolution d'impression inscrite dans le fichier. */
  dpi: number
}

export interface ExportProgress {
  done: number
  total: number
  message?: string
}

export interface AppActions {
  /** Ouvre une image, un RAW, une vidéo ou un projet (dialogue si pas de chemin). */
  openMedia(path?: string): Promise<void>
  newProject(): void
  /**
   * Nouveau projet à taille de canevas fixe (onglet vide réutilisé, sinon nouvel
   * onglet). Avec `duration` (s) : durée fixe, une vidéo placée y est coupée.
   */
  newCanvasProject(canvas: Canvas, duration?: number): void
  /** Place le premier média (dialogue) dans le projet de cet onglet (canevas vide). */
  placeMedia(): Promise<void>
  /** « Ajouter un média » : nouveau calque média au-dessus du calque actif (dialogue si pas de chemin). */
  addMedia(path?: string): Promise<void>
  /** « Remplacer le média » du calque média donné, sinon de l'actif (ou du seul du projet). */
  replaceMedia(layerId?: string, path?: string): Promise<void>
  openProject(path?: string): Promise<void>
  saveProject(saveAs?: boolean): Promise<void>
  /** Export : renvoie le chemin écrit, ou null si annulé par l'utilisateur. */
  exportMedia(
    kind: ExportKind,
    options: ExportOptions,
    onProgress: (p: ExportProgress) => void,
    signal: AbortSignal,
  ): Promise<string | null>
  /**
   * Analyse l'entrée du calque `layerId` sur toute la timeline (bouton
   * « Analyser »). Vidéo sans rien en dessous : la vidéo seule (ffmpeg) ;
   * sinon le projet rendu image par image jusqu'au calque exclu. Mis en cache.
   */
  analyzeLayer(layerId: string, kind: string, onProgress: (done: number, total: number) => void, signal: AbortSignal): Promise<AnalysisInfo>
}

export interface Playback {
  play(): void
  pause(): void
  toggle(): void
  step(frames: number): void
  seek(time: number): void
}

export interface TabInfo {
  id: string
  title: string
  /** Modifications non enregistrées. */
  dirty: boolean
  kind: 'image' | 'video' | 'none'
}

/** Onglets : un projet complet par onglet ; seul l'actif est monté. */
export interface WorkspaceApi {
  tabs(): TabInfo[]
  activeId(): string
  /** Services de l'onglet actif. */
  activeServices(): Services
  /** Change à chaque modification (onglets, titres, état enregistré). */
  version(): number
  subscribe(fn: () => void): () => void
  activate(id: string): void
  /** Onglet suivant (+1) ou précédent (−1). */
  cycle(dir: 1 | -1): void
  newTab(): void
  /** Demande confirmation si l'onglet a des modifications non enregistrées. */
  close(id: string): Promise<void>
}

export interface Services {
  platform: Platform
  store: DocumentStore
  session: SessionStore
  effects: EffectRegistry
  tools: ToolRegistry
  renderer: RendererApi
  actions: AppActions
  playback: Playback
  workspace: WorkspaceApi
}

export const ServicesContext = createContext<Services | null>(null)

export function useServices(): Services {
  const s = useContext(ServicesContext)
  if (!s) throw new Error('ServicesContext manquant')
  return s
}

/** Sélecteur sur le projet. Le sélecteur doit renvoyer une valeur stable (référence du projet ou primitive). */
export function useProject<T>(select: (p: Project) => T): T {
  const { store } = useServices()
  return useSyncExternalStore(store.subscribe, () => select(store.get()))
}

export function useSession<T>(select: (s: SessionState) => T): T {
  const { session } = useServices()
  return useSyncExternalStore(session.subscribe, () => select(session.get()))
}

/** Re-rendu à chaque notification du renderer (stats, erreurs). */
export function useRendererTick(): number {
  const { renderer } = useServices()
  return useSyncExternalStore(
    (fn) => renderer.subscribe(fn),
    () => renderer.stats().graphMs + renderer.layerErrors().size * 1e6 + (renderer.stats().busy ? 0.5 : 0),
  )
}

/** Temps courant aligné sur la trame. */
export function useFrameTime(): number {
  const fps = useProject((p) => p.timeline.fps)
  const t = useSession((s) => s.time)
  return Math.round(t * fps) / fps
}
