// Médias introuvables à l'ouverture d'un projet (déplacés, renommés, disque
// débranché) : chacun avec son dernier emplacement et « Rechercher… ». Un
// fichier retrouvé relie aussi ceux du même dossier. La croix ferme la
// fenêtre : les calques restent vides, marqués d'une alerte qui la rouvre.

import { Icon } from './icons'
import { useServices, useSession } from './services'
import { ModalClose } from './ModalClose'

export function MissingMediaDialog() {
  const { actions } = useServices()
  const missing = useSession((s) => s.missingMedia)
  const hidden = useSession((s) => s.missingHidden)
  if (!missing.length || hidden) return null

  return (
    <div className="modal-back">
      <div className="modal missing" role="dialog" aria-label="Médias introuvables">
        <ModalClose onClose={() => actions.dismissMissing()} />
        <h3>Médias introuvables</h3>
        <p className="recovery-sub">
          {missing.length} fichier{missing.length > 1 ? 's' : ''} déplacé{missing.length > 1 ? 's' : ''} ou renommé{missing.length > 1 ? 's' : ''}
        </p>
        <div className="recovery-list">
          {missing.map((m) => (
            <div key={m.layerId} className="missing-item">
              <span className="recovery-name">{m.name}</span>
              <span className="recovery-meta" title={m.path}>
                {m.path}
              </span>
              <button className="missing-find" title="Rechercher le fichier" onClick={() => void actions.relinkMissing(m.layerId)}>
                <Icon name="search" size={16} />
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
