// Store du projet : état immuable + historique annuler / rétablir.
//
//   store.apply('Exposition', p => setParam(p, id, 'exposure', 1, t), { coalesce: `param:${id}:exposure` })
//
// - `coalesce` : les modifications successives avec la même clé (glisser un
//   curseur) fusionnent en une seule entrée d'historique.
// - begin / commit : un outil qui fait un geste (trait de pinceau) groupe ses
//   modifications ; cancel restaure l'état d'avant le geste.

import { Emitter } from '../lib/util'
import { emptyProject, type Project } from './types'

interface Entry {
  label: string
  before: Project
  after: Project
  coalesce?: string
  at: number
}

const COALESCE_MS = 1200
const MAX_HISTORY = 200

export class DocumentStore {
  private state: Project
  private undoStack: Entry[] = []
  private redoStack: Entry[] = []
  private tx: { label: string; before: Project } | null = null
  private emitter = new Emitter<Project>()
  /** Incrémenté à chaque changement (utile pour les caches). */
  revision = 0

  constructor(initial: Project = emptyProject()) {
    this.state = initial
  }

  get = (): Project => this.state

  subscribe = (fn: (p: Project) => void): (() => void) => this.emitter.subscribe(fn)

  private set(next: Project) {
    if (next === this.state) return
    this.state = next
    this.revision++
    this.emitter.emit(next)
  }

  apply(label: string, fn: (p: Project) => Project, opts: { coalesce?: string } = {}): void {
    const before = this.state
    const after = fn(before)
    if (after === before) return
    if (this.tx) {
      this.set(after)
      return
    }
    const last = this.undoStack[this.undoStack.length - 1]
    const now = performance.now()
    if (opts.coalesce && last && last.coalesce === opts.coalesce && now - last.at < COALESCE_MS) {
      last.after = after
      last.at = now
    } else {
      this.undoStack.push({ label, before, after, coalesce: opts.coalesce, at: now })
      if (this.undoStack.length > MAX_HISTORY) this.undoStack.shift()
    }
    this.redoStack = []
    this.set(after)
  }

  begin(label: string): void {
    if (this.tx) this.commit()
    this.tx = { label, before: this.state }
  }

  commit(): void {
    const tx = this.tx
    this.tx = null
    if (!tx || tx.before === this.state) return
    this.undoStack.push({ label: tx.label, before: tx.before, after: this.state, at: performance.now() })
    this.redoStack = []
  }

  cancel(): void {
    const tx = this.tx
    this.tx = null
    if (tx) this.set(tx.before)
  }

  get inTransaction(): boolean {
    return this.tx !== null
  }

  canUndo = (): boolean => this.undoStack.length > 0
  canRedo = (): boolean => this.redoStack.length > 0
  undoLabel = (): string | undefined => this.undoStack[this.undoStack.length - 1]?.label
  redoLabel = (): string | undefined => this.redoStack[this.redoStack.length - 1]?.label

  undo(): void {
    if (this.tx) this.commit()
    const e = this.undoStack.pop()
    if (!e) return
    this.redoStack.push(e)
    this.set(e.before)
  }

  redo(): void {
    const e = this.redoStack.pop()
    if (!e) return
    this.undoStack.push({ ...e, coalesce: undefined })
    this.set(e.after)
  }

  /** Remplace tout le projet (ouverture) et vide l'historique. */
  replace(p: Project): void {
    this.tx = null
    this.undoStack = []
    this.redoStack = []
    this.set(p)
    this.savedRevision = this.revision
  }

  // --- Modifications non enregistrées -----------------------------------------

  private savedRevision = 0

  /** À appeler après un enregistrement (ou quand l'état courant n'a rien à perdre). */
  markSaved(): void {
    this.savedRevision = this.revision
    this.emitter.emit(this.state)
  }

  /** Marque l'état courant comme non enregistré (projet récupéré après un plantage). */
  markUnsaved(): void {
    this.savedRevision = -1
    this.emitter.emit(this.state)
  }

  isDirty = (): boolean => this.revision !== this.savedRevision
}
