// CONTRAT DES OUTILS — seul fichier (avec src/document et src/lib) qu'un outil
// a le droit d'importer. Voir CONTRIBUTING_TOOLS.md.
//
// Un outil = un dossier src/tools/<id>/ dont index.ts exporte par défaut un
// ToolDefinition. Il est découvert automatiquement. Un outil n'écrit QUE dans
// le document (projet, via le store et ses opérations) ou la session (vue,
// sélection) ; il ne touche jamais au GL ni à React.
//
// Code partagé entre outils : src/tools/_kit/ (importable par tous les outils,
// ignoré par le registre).

import type { ParamSchemaMap } from '../document/params'
import type { SessionState, ViewState } from '../document/session'
import type { Layer, Project } from '../document/types'
import type { ViewTransform } from '../lib/view'

export type { ViewTransform } from '../lib/view'

export interface ToolPointerEvent {
  /** Position dans le viewer, pixels CSS depuis le coin haut-gauche. */
  screen: [number, number]
  /** Position dans l'image pleine résolution (pixels, peut sortir de l'image). */
  image: [number, number]
  /** Position normalisée (0..1) — celle des paramètres 'point' et des masques. */
  uv: [number, number]
  button: number
  buttons: number
  pressure: number
  pointerType: string
  shiftKey: boolean
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
}

export interface ToolWheelEvent extends ToolPointerEvent {
  deltaX: number
  deltaY: number
}

/** Accès au document offert aux outils. */
export interface ToolDocument {
  get(): Project
  /** Modification annulable (voir DocumentStore.apply). */
  apply(label: string, fn: (p: Project) => Project, opts?: { coalesce?: string }): void
  /** Geste : toutes les modifications jusqu'à commit() forment une seule annulation. */
  begin(label: string): void
  commit(): void
  cancel(): void
}

export interface ToolSession {
  get(): SessionState
  setView(view: Partial<ViewState>): void
  setActiveLayer(id: string | null): void
}

export interface ToolContext {
  document: ToolDocument
  session: ToolSession
  /** Transformation de vue courante (recalculée à chaque appel). */
  view(): ViewTransform
  /** Taille du viewer en pixels CSS. */
  viewportSize(): [number, number]
  /**
   * Taille de l'image pleine résolution ([0,0] sans rien à afficher) : celle
   * du canevas fixe s'il y en a un (project.canvas), sinon celle du premier
   * calque média.
   */
  imageSize(): [number, number]
  /**
   * Taille pleine résolution du calque média `layerId` ([0,0] tant que sa
   * trame n'est pas arrivée) ; sans argument, celle du premier calque média.
   */
  mediaSize(layerId?: string): [number, number]
  /** Calque actif (ou null). */
  activeLayer(): Layer | null
  /** Valeurs des options de l'outil (schéma `options`). */
  options(): Record<string, unknown>
  /** Modifie une option de l'outil (ex. taille du pinceau avec [ ]) : la barre d'options suit. */
  setOption(key: string, value: unknown): void
  /** Redessine la surcouche 2D (poignées, curseur de pinceau...). */
  requestOverlay(): void
  /** Change le curseur CSS du viewer. */
  setCursor(cursor: string): void
}

export interface ToolInstance {
  onPointerDown?(e: ToolPointerEvent): void
  onPointerMove?(e: ToolPointerEvent): void
  onPointerUp?(e: ToolPointerEvent): void
  /** Le pointeur quitte le viewer (cacher le curseur de pinceau…). */
  onPointerLeave?(): void
  /** Geste interrompu par le système (perte de capture, stylet…) : annuler proprement. */
  onPointerCancel?(): void
  /** Renvoyer true si l'outil a consommé la molette (sinon : zoom par défaut). */
  onWheel?(e: ToolWheelEvent): boolean
  /** Renvoyer true si la touche est consommée. */
  onKeyDown?(e: KeyboardEvent): boolean
  onKeyUp?(e: KeyboardEvent): boolean
  /** Dessin de la surcouche en pixels CSS (le contexte est déjà mis à l'échelle du DPR). */
  drawOverlay?(g: CanvasRenderingContext2D): void
  dispose?(): void
}

export interface ToolDefinition {
  /** = nom du dossier. kebab-case. */
  id: string
  /** Nom affiché (français). */
  name: string
  /** Nom d'une icône du pack de l'app (src/ui/icons.tsx, ex. 'brush') ; sinon 1-2 caractères. */
  icon: string
  /** Raccourci clavier (une touche, ex. 'h'). */
  shortcut?: string
  /** Curseur CSS par défaut. */
  cursor?: string
  /** Options affichées dans la barre d'options (UI générée). */
  options?: ParamSchemaMap
  /** Restreint l'outil à certains calques (ex. fluidité : calques de l'effet 'liquify'). */
  appliesTo?: (layer: Layer | null, project: Project) => boolean
  /** Ordre dans la barre d'outils (petit = en haut). */
  order?: number
  devOnly?: boolean
  create(ctx: ToolContext): ToolInstance
}

export function defineTool(def: ToolDefinition): ToolDefinition {
  return def
}
