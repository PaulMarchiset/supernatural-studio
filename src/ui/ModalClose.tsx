// Fermer une fenêtre : petite croix carrée en haut à droite (Échap aussi).

import { Icon } from './icons'

export function ModalClose({ onClose, disabled }: { onClose: () => void; disabled?: boolean }) {
  return (
    <button className="icon-btn modal-x" title="Fermer  Échap" aria-label="Fermer" onClick={onClose} disabled={disabled}>
      <Icon name="x" size={16} />
    </button>
  )
}
