// Aide → Raccourcis : tous les raccourcis et gestes, par thème. Les outils
// viennent du registre (nom et touche de chacun) : rien à tenir à jour ici.

import { useEffect } from 'react'

import { useServices } from './services'
import { formatShortcut } from './shortcuts'
import { ModalClose } from './ModalClose'

type Entry = [keys: string, what: string]

const GROUPS: { title: string; entries: Entry[] }[] = [
  {
    title: 'Fichier',
    entries: [
      ['Ctrl+N', 'Nouveau projet'],
      ['Ctrl+O', 'Ouvrir un média ou un projet'],
      ['Ctrl+Maj+O', 'Ouvrir un projet'],
      ['Ctrl+S', 'Enregistrer'],
      ['Ctrl+Maj+S', 'Enregistrer sous'],
      ['Ctrl+E', 'Exporter'],
      ['Ctrl+T', 'Nouvel onglet'],
      ['Ctrl+W', "Fermer l'onglet"],
      ['Ctrl+Tab', 'Onglet suivant (Maj : précédent)'],
    ],
  },
  {
    title: 'Calques',
    entries: [
      ['Ctrl+Z', 'Annuler'],
      ['Ctrl+Maj+Z', 'Rétablir'],
      ['Maj+A', 'Ajouter un effet'],
      ['Ctrl+Maj+M', 'Ajouter un média'],
      ['Ctrl+J', 'Dupliquer'],
      ['Ctrl+G', 'Grouper'],
      ['Ctrl+]', 'Monter'],
      ['Ctrl+[', 'Descendre'],
      ['Suppr', 'Supprimer'],
    ],
  },
  {
    title: 'Lecture et timeline',
    entries: [
      ['Espace', 'Lecture / pause'],
      ['← →', 'Trame précédente / suivante (Maj : 10)'],
      ['Origine', 'Début'],
      ['+ −', 'Zoom de la timeline'],
      ['Molette', 'Zoom de la timeline (sur la barre de temps)'],
      ['Maj+Molette', 'Défiler la timeline'],
      ['Maj+Clic', 'Sélectionner plusieurs images-clés'],
      ['Glisser', 'Sélectionner les images-clés d’une zone'],
      ['F9', 'Courbe douce sur les images-clés'],
      ['Échap', 'Désélectionner'],
    ],
  },
  {
    title: 'Image',
    entries: [
      ['Molette', 'Zoom'],
      ['Ctrl+0', 'Ajuster à la fenêtre'],
      ['Ctrl+1', 'Taille réelle'],
      ['Ctrl++ Ctrl+−', 'Zoom avant / arrière'],
      ['Clic molette', 'Déplacer la vue'],
      ['[ ]', 'Taille du pinceau (Alt+Molette aussi)'],
    ],
  },
]

export function ShortcutsDialog({ onClose }: { onClose: () => void }) {
  const { platform, tools } = useServices()
  const fmt = (k: string) => formatShortcut(k, platform.os)
  const toolEntries: Entry[] = tools
    .list()
    .filter((t) => t.shortcut)
    .map((t) => [t.shortcut!.toUpperCase(), t.name])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal shortcuts" onClick={(e) => e.stopPropagation()}>
        <ModalClose onClose={onClose} />
        <h3>Raccourcis</h3>
        <div className="shortcuts-grid">
          {[...GROUPS, { title: 'Outils', entries: toolEntries }].map((g) => (
            <section key={g.title}>
              <h4>{g.title}</h4>
              {g.entries.map(([k, what]) => (
                <div key={k + what} className="shortcut-row">
                  <kbd>{fmt(k)}</kbd>
                  <span>{what}</span>
                </div>
              ))}
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
