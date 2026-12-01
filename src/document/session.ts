// État de session : non sérialisé, hors historique (vue, sélection, temps,
// outil actif). Les outils et l'UI y écrivent comme dans le projet.

import { Emitter } from '../lib/util'
import type { KeyRef } from './keyframes'
import type { MissingMedia } from './relink'
import type { TimeView } from '../lib/timeview'

export interface ViewState {
  /** Pixels écran (CSS) par pixel image pleine résolution. */
  zoom: number
  /** Position du centre de l'image dans le viewer, en pixels CSS depuis le centre du viewer. */
  panX: number
  panY: number
  /** Ajuster automatiquement à la fenêtre (désactivé dès qu'on zoome / déplace). */
  fit: boolean
}

export interface SessionState {
  view: ViewState
  activeLayerId: string | null
  activeToolId: string
  /** Options de chaque outil (valeurs issues de son schéma). */
  toolOptions: Record<string, Record<string, unknown>>
  /** Son sélectionné dans la timeline : 'video' (son de la vidéo principale) ou l'id d'une piste. */
  selectedSound: string | null
  /** Images-clés sélectionnées dans la timeline (Maj / Ctrl + clic), toutes sur le même calque. */
  keySelection: { layerId: string; keys: KeyRef[] } | null
  /** Médias introuvables à l'ouverture du projet (fenêtre « Médias introuvables »). */
  missingMedia: MissingMedia[]
  /** Fenêtre « Médias introuvables » fermée (« Plus tard ») ; l'icône du calque la rouvre. */
  missingHidden: boolean
  /** Partie visible de la timeline (null : toute la durée). */
  timeView: TimeView | null
  /** Temps courant en secondes. */
  time: number
  playing: boolean
  loop: boolean
  /** Message d'état / d'erreur affiché en bas. */
  status: { text: string; kind: 'info' | 'error' | 'busy' } | null
}

export function initialSession(): SessionState {
  return {
    view: { zoom: 1, panX: 0, panY: 0, fit: true },
    activeLayerId: null,
    activeToolId: 'pan-zoom',
    toolOptions: {},
    keySelection: null,
    selectedSound: null,
    timeView: null,
    missingMedia: [],
    missingHidden: false,
    time: 0,
    playing: false,
    loop: true,
    status: null,
  }
}

export class SessionStore {
  private state = initialSession()
  private emitter = new Emitter<SessionState>()

  get = (): SessionState => this.state
  subscribe = (fn: (s: SessionState) => void): (() => void) => this.emitter.subscribe(fn)

  update(patch: Partial<SessionState> | ((s: SessionState) => Partial<SessionState>)): void {
    const p = typeof patch === 'function' ? patch(this.state) : patch
    this.state = { ...this.state, ...p }
    this.emitter.emit(this.state)
  }

  setView(view: Partial<ViewState>): void {
    this.update((s) => ({ view: { ...s.view, ...view } }))
  }

  setToolOption(toolId: string, key: string, value: unknown): void {
    this.update((s) => ({
      toolOptions: { ...s.toolOptions, [toolId]: { ...s.toolOptions[toolId], [key]: value } },
    }))
  }

  setStatus(text: string | null, kind: 'info' | 'error' | 'busy' = 'info'): void {
    this.update({ status: text ? { text, kind } : null })
  }
}
