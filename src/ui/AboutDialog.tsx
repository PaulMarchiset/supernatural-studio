// À propos : le logo, la version et le créateur, Paul Marchiset, avec le lien
// vers son portfolio (ouvert dans le navigateur par défaut).

import { useServices } from './services'

const PORTFOLIO = 'https://paulmarchiset.me'

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const { platform, session } = useServices()
  const open = () =>
    void platform.openUrl(PORTFOLIO).catch((e) => session.setStatus(`Lien impossible à ouvrir : ${e instanceof Error ? e.message : String(e)}`, 'error'))

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal about" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="about-body">
          <div className="about-logo" aria-hidden>
            <svg viewBox="0 0 1375 1375">
              <path fill="currentColor" d="M1230 395L730 1145H230V645L980 145L1230 395ZM414 961H643.881L980 395L414 759.356V961Z" />
            </svg>
          </div>
          <div className="about-text">
            <h3>Supernatural Studio</h3>
            <p className="about-version">{__APP_VERSION__} bêta</p>
            <button className="about-author" onClick={open} title={PORTFOLIO}>
              <span className="about-by">Créé par</span>
              <span className="about-name">Paul Marchiset</span>
              <span className="about-link">paulmarchiset.me ↗</span>
            </button>
          </div>
        </div>
        <div className="modal-actions">
          <button onClick={onClose} autoFocus>
            Fermer
          </button>
        </div>
      </div>
    </div>
  )
}
