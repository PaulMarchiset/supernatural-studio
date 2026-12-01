// Question posée dans l'app (remplace les boîtes du système) : titre, message,
// boutons en bas. Entrée = bouton principal, Échap / clic à côté = annuler.

import { useEffect } from 'react'

import type { DialogRequest } from './services'

export function AppDialog({ request, onAnswer }: { request: DialogRequest; onAnswer: (value: string) => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        onAnswer(request.cancel)
      } else if (e.key === 'Enter') {
        const primary = request.buttons.find((b) => b.primary)
        if (!primary) return
        e.preventDefault()
        e.stopPropagation()
        onAnswer(primary.value)
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [request, onAnswer])

  const n = request.buttons.length
  return (
    <div className="modal-back dialog-back" onClick={() => onAnswer(request.cancel)}>
      <div className="modal app-dialog" role="alertdialog" aria-label={request.title} onClick={(e) => e.stopPropagation()}>
        <h3>{request.title}</h3>
        <p className="app-dialog-msg">{request.message}</p>
        <div className={`modal-actions${n === 3 ? ' three' : n === 1 ? ' one' : ''}`}>
          {request.buttons.map((b) => (
            <button
              key={b.value}
              className={b.primary ? 'primary' : b.danger ? 'danger' : undefined}
              onClick={() => onAnswer(b.value)}
              autoFocus={b.primary}
            >
              {b.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
