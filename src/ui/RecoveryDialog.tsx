// Récupération après une fermeture inattendue (plantage, coupure) : les
// projets non enregistrés retrouvés au lancement, à cocher ; « Récupérer »
// rouvre les cochés (non enregistrés), « Supprimer » efface toutes les copies.

import { useState } from 'react'

import type { RecoveryItem, WorkspaceApi } from './services'

/** « à l'instant », « il y a 12 min », « il y a 3 h », sinon la date. */
function since(savedAt: number, now = Date.now()): string {
  const min = Math.round((now - savedAt) / 60_000)
  if (min < 1) return "à l'instant"
  if (min < 60) return `il y a ${min} min`
  if (min < 24 * 60) return `il y a ${Math.round(min / 60)} h`
  return new Date(savedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p

export function RecoveryDialog({ workspace, items }: { workspace: WorkspaceApi; items: RecoveryItem[] }) {
  const [chosen, setChosen] = useState(() => new Set(items.map((i) => i.id)))
  const [busy, setBusy] = useState(false)
  const toggle = (id: string) =>
    setChosen((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })
  const resolve = (ids: string[]) => {
    setBusy(true)
    void workspace.resolveRecovery(ids)
  }

  return (
    <div className="modal-back">
      <div className="modal recovery" role="dialog" aria-label="Récupération">
        <h3>Récupération</h3>
        <p className="recovery-sub">Fermeture inattendue · non enregistré</p>
        <div className="recovery-list">
          {items.map((it) => (
            <button key={it.id} className={`recovery-item${chosen.has(it.id) ? ' on' : ''}`} onClick={() => toggle(it.id)} disabled={busy}>
              <span className="recovery-check" aria-hidden />
              <span className="recovery-name">{it.name}</span>
              <span className="recovery-meta">
                {it.path ? fileName(it.path) : 'jamais enregistré'} · {since(it.savedAt)}
              </span>
            </button>
          ))}
        </div>
        <div className="modal-actions">
          <button onClick={() => resolve([])} disabled={busy} title="Effacer toutes les copies">
            Supprimer
          </button>
          <button className="primary" onClick={() => resolve([...chosen])} disabled={busy || chosen.size === 0} autoFocus>
            Récupérer{items.length > 1 ? ` (${chosen.size})` : ''}
          </button>
        </div>
      </div>
    </div>
  )
}
