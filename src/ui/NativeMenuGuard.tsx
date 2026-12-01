// Clic droit : jamais le menu du navigateur (WebView2 / WebKit : « Précédent »,
// « Inspecter »…). Les éléments qui ont leur propre menu l'ouvrent déjà
// (onContextMenu + preventDefault) ; ailleurs, rien. Dans un champ de texte,
// un petit menu de l'app : couper, copier, coller, tout sélectionner.

import { useEffect, useState } from 'react'

import { ContextMenu } from './ContextMenu'

type Field = HTMLInputElement | HTMLTextAreaElement

const TEXT_TYPES = new Set(['text', 'search', 'number', 'url', 'email', ''])

function textField(t: EventTarget | null): Field | null {
  if (t instanceof HTMLTextAreaElement) return t
  if (t instanceof HTMLInputElement && TEXT_TYPES.has(t.type)) return t
  return null
}

export function NativeMenuGuard() {
  const [menu, setMenu] = useState<{ x: number; y: number; field: Field } | null>(null)

  useEffect(() => {
    // Après React (phase de bouillonnement sur window) : un menu de l'app a déjà fait preventDefault.
    const onMenu = (e: MouseEvent) => {
      if (e.defaultPrevented) return
      e.preventDefault()
      const field = textField(e.target)
      if (field && !field.disabled) {
        field.focus()
        setMenu({ x: e.clientX, y: e.clientY, field })
      }
    }
    window.addEventListener('contextmenu', onMenu)
    return () => window.removeEventListener('contextmenu', onMenu)
  }, [])

  if (!menu) return null
  const { field } = menu
  const hasSelection = (field.selectionStart ?? 0) !== (field.selectionEnd ?? 0)
  const readOnly = field.readOnly
  // execCommand agit sur le champ qui a le focus et prévient React (événement input).
  const run = (cmd: string, value?: string) => {
    field.focus()
    document.execCommand(cmd, false, value)
  }
  return (
    <ContextMenu
      x={menu.x}
      y={menu.y}
      onClose={() => setMenu(null)}
      items={[
        { label: 'Couper', shortcut: 'Ctrl+X', run: () => run('cut'), disabled: !hasSelection || readOnly },
        { label: 'Copier', shortcut: 'Ctrl+C', run: () => run('copy'), disabled: !hasSelection },
        {
          label: 'Coller',
          shortcut: 'Ctrl+V',
          disabled: readOnly,
          run: () =>
            void navigator.clipboard
              .readText()
              .then((t) => run('insertText', t))
              .catch(() => run('paste')),
        },
        'sep',
        { label: 'Tout sélectionner', shortcut: 'Ctrl+A', run: () => field.select() },
      ]}
    />
  )
}
