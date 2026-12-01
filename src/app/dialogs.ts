// Questions posées dans l'app (au lieu des boîtes de dialogue du système) :
// une file de demandes, affichées une à une par l'UI (AppDialog), chacune
// résolue par le bouton choisi. Remplace Platform.confirm / choose.

import { Emitter } from '../lib/util'
import type { DialogRequest } from '../ui/services'

export function createDialogs() {
  const emitter = new Emitter()
  const queue: { req: DialogRequest; resolve: (v: string) => void }[] = []
  let next = 1

  function open(req: Omit<DialogRequest, 'id'>): Promise<string> {
    return new Promise((resolve) => {
      queue.push({ req: { ...req, id: next++ }, resolve })
      if (queue.length === 1) emitter.emit()
    })
  }

  return {
    subscribe: (fn: () => void) => emitter.subscribe(fn),
    /** Demande affichée (la première de la file), ou null. */
    current: (): DialogRequest | null => queue[0]?.req ?? null,
    /** Réponse à la demande affichée. */
    answer(value: string) {
      const q = queue.shift()
      if (!q) return
      q.resolve(value)
      emitter.emit()
    },
    confirm({ title, message, ok, cancel }: { title: string; message: string; ok: string; cancel: string }): Promise<boolean> {
      return open({
        title,
        message,
        buttons: [
          { value: 'cancel', label: cancel },
          { value: 'ok', label: ok, primary: true },
        ],
        cancel: 'cancel',
      }).then((v) => v === 'ok')
    },
    choose({ title, message, yes, no, cancel }: { title: string; message: string; yes: string; no: string; cancel: string }): Promise<'yes' | 'no' | 'cancel'> {
      return open({
        title,
        message,
        buttons: [
          { value: 'cancel', label: cancel },
          { value: 'no', label: no, danger: true },
          { value: 'yes', label: yes, primary: true },
        ],
        cancel: 'cancel',
      }) as Promise<'yes' | 'no' | 'cancel'>
    },
  }
}

export type Dialogs = ReturnType<typeof createDialogs>
