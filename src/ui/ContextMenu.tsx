// Menu contextuel (clic droit) : positionné au curseur, se ferme au clic
// ailleurs, avec Échap ou au défilement.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { Icon } from './icons'
import { useServices } from './services'
import { formatShortcut } from './shortcuts'

export type ContextItem = { label: string; icon?: string; shortcut?: string; run: () => void; disabled?: boolean; danger?: boolean } | 'sep'

export function ContextMenu({ x, y, items, onClose }: { x: number; y: number; items: ContextItem[]; onClose: () => void }) {
  const { platform } = useServices()
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })

  // Reste dans la fenêtre.
  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos({ left: Math.min(x, window.innerWidth - r.width - 4), top: Math.min(y, window.innerHeight - r.height - 4) })
  }, [x, y])

  useEffect(() => {
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('wheel', onClose, true)
    window.addEventListener('blur', onClose)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('wheel', onClose, true)
      window.removeEventListener('blur', onClose)
    }
  }, [onClose])

  return (
    <div ref={ref} className="ctx-menu" style={pos} onContextMenu={(e) => e.preventDefault()}>
      {items.map((it, i) =>
        it === 'sep' ? (
          <div key={i} className="ctx-sep" />
        ) : (
          <button
            key={i}
            className={`ctx-item${it.danger ? ' danger' : ''}`}
            disabled={it.disabled}
            onClick={() => {
              onClose()
              it.run()
            }}
          >
            <span className="ctx-icon">{it.icon ? <Icon name={it.icon} size={14} /> : null}</span>
            <span className="ctx-label">{it.label}</span>
            {it.shortcut ? <span className="ctx-shortcut">{formatShortcut(it.shortcut, platform.os)}</span> : null}
          </button>
        ),
      )}
    </div>
  )
}
