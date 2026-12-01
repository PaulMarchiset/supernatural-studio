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
import type { Preset } from '../document/presets'
import type { EffectLayer } from '../document/types'

export type ExportKind = 'png' | 'tiff' | 'h264' | 'prores'

export interface ExportOptions {
  /** TIFF : 16 bits sRGB, ou 32 bits flottant linéaire (calcul en 32 bits). */
  depth: 16 | 32
  /** Images : résolution d'impression inscrite dans le fichier. */
  dpi: number
  /** Crédits de l'auteur (ex. « © 2026 Nom »), écrits dans les métadonnées (Author / Artist, Copyright). */
  credit?: string
  /** Crédits incrustés en bas de l'image (null : seulement dans les métadonnées). */
  burn?: 'left' | 'center' | 'right' | null
  /** Police des crédits incrustés (famille installée ; absente = celle de l'app). */
  burnFont?: string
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
  /** « Ajouter un son » : piste son posée à la tête de lecture (dialogue si pas de chemin). */
  addAudio(path?: string): Promise<void>
  /** Forme d'onde d'un fichier son (crêtes 0..1) et sa durée, une fois décodé. */
  soundPeaks(path: string): Promise<{ peaks: Float32Array; duration: number }>
  /** « Remplacer le média » du calque média donné, sinon de l'actif (ou du seul du projet). */
  replaceMedia(layerId?: string, path?: string): Promise<void>
  openProject(path?: string): Promise<void>
  saveProject(saveAs?: boolean): Promise<void>
  /** Paquet .pmp : le projet et tous ses médias dans un seul fichier, à envoyer. */
  exportPackage(): Promise<void>
  /** Fenêtre « Médias introuvables » : chercher le fichier d'un calque (relie aussi ceux du même dossier). */
  relinkMissing(layerId: string): Promise<void>
  /** Ferme la fenêtre « Médias introuvables » (les calques restent vides, marqués d'une alerte). */
  dismissMissing(): void
  /** Rouvre la fenêtre « Médias introuvables ». */
  showMissing(): void
  /** Chemin du .pmx de l'onglet (null : jamais enregistré). */
  projectPath(): string | null
  /** Rouvre une copie de secours : projet non enregistré, rattaché à son .pmx d'origine s'il en avait un. */
  restoreProject(contents: string, path: string | null): void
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

/** Question posée dans l'app (app/dialogs.ts, affichée par AppDialog). */
export interface DialogButton {
  value: string
  label: string
  primary?: boolean
  danger?: boolean
}

export interface DialogRequest {
  id: number
  title: string
  message: string
  buttons: DialogButton[]
  /** Valeur renvoyée par Échap ou un clic à côté. */
  cancel: string
}

/** Projet non enregistré retrouvé au lancement (copie de secours). */
export interface RecoveryItem {
  id: string
  name: string
  /** .pmx d'origine (null : jamais enregistré). */
  path: string | null
  savedAt: number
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
  /** Copies de secours en attente d'une réponse (fenêtre Récupération). */
  recoveryItems(): RecoveryItem[]
  /** Rouvre les copies `ids` puis efface toutes les copies trouvées au lancement. */
  resolveRecovery(ids: string[]): Promise<void>
  /** Question en attente (confirmations, fermeture), ou null. */
  dialog(): DialogRequest | null
  answerDialog(value: string): void
}

/** Préréglages d'effets, partagés par tous les onglets (app/presets.ts). */
export interface PresetsApi {
  list(): Preset[]
  version(): number
  subscribe(fn: () => void): () => void
  /** Enregistre les réglages du calque sous ce nom (remplace un préréglage du même nom et du même effet). */
  save(layer: EffectLayer, name: string): Preset
  remove(id: string): void
}

export interface Services {
  platform: Platform
  presets: PresetsApi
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
