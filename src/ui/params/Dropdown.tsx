// Menu déroulant de l'app (remplace le <select> natif) : même style que les
// autres menus, séparateurs entre groupes, clavier (↑ ↓ Entrée Échap) et
// aperçu au survol (`onPreview`, appelé avec null quand on annule).

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { Icon } from '../icons'

export interface DropdownOption {
  value: string
  label: string
  /** Un changement de groupe trace un séparateur. */
  group?: string
}

export function Dropdown({
  value,
  options,
  onChange,
  onPreview,
  className,
  title,
}: {
  value: string
  options: DropdownOption[]
  onChange: (v: string) => void
  /** Survol / navigation clavier : valeur à prévisualiser, null = annuler l'aperçu. */
  onPreview?: (v: string | null) => void
  className?: string
  title?: string
}) {
  const [open, setOpen] = useState(false)
  const [hot, setHot] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; maxHeight: number; up: boolean } | null>(null)
  const btnRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const current = options.find((o) => o.value === value)

  const close = (picked?: string) => {
    setOpen(false)
    if (picked !== undefined) onChange(picked)
    else onPreview?.(null)
  }

  // Position fixe sous le bouton (ou au-dessus s'il manque de place).
  useLayoutEffect(() => {
    if (!open || !btnRef.current) return
    const r = btnRef.current.getBoundingClientRect()
    const below = window.innerHeight - r.bottom - 8
    const above = r.top - 8
    const wanted = options.length * 30 + 8
    const up = below < Math.min(wanted, 240) && above > below
    setPos({ left: r.left, top: up ? r.top - 4 : r.bottom + 4, width: Math.max(r.width, 160), maxHeight: up ? above : below, up })
  }, [open, options.length])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!listRef.current?.contains(e.target as Node) && !btnRef.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  })

  // Garde l'élément actif visible pendant la navigation au clavier.
  useEffect(() => {
    listRef.current?.querySelector('.dd-item.hot')?.scrollIntoView({ block: 'nearest' })
  }, [hot, open])

  const move = (d: number) => {
    const n = (hot + d + options.length) % options.length
    setHot(n)
    onPreview?.(options[n].value)
  }

  return (
    <>
      <button
        ref={btnRef}
        className={`dd ${className ?? ''}${open ? ' on' : ''}`}
        title={title}
        onClick={() => {
          if (open) return close()
          setHot(Math.max(0, options.findIndex((o) => o.value === value)))
          setOpen(true)
        }}
        onKeyDown={(e) => {
          if (!open) {
            if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
              e.preventDefault()
              setHot(Math.max(0, options.findIndex((o) => o.value === value)))
              setOpen(true)
            }
            return
          }
          e.preventDefault()
          if (e.key === 'Escape') close()
          else if (e.key === 'ArrowDown') move(1)
          else if (e.key === 'ArrowUp') move(-1)
          else if (e.key === 'Enter') close(options[hot].value)
        }}
      >
        <span className="dd-label">{current?.label ?? '—'}</span>
        <Icon name="chevron-down" size={14} />
      </button>
      {open && pos ? (
        <div
          ref={listRef}
          className="dd-list"
          style={{
            left: pos.left,
            width: pos.width,
            maxHeight: pos.maxHeight,
            ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }),
          }}
          onPointerLeave={() => onPreview?.(null)}
        >
          {options.map((o, i) => (
            <div key={o.value}>
              {i > 0 && o.group !== undefined && o.group !== options[i - 1].group ? <div className="dd-sep" /> : null}
              <button
                className={`dd-item${i === hot ? ' hot' : ''}${o.value === value ? ' current' : ''}`}
                onPointerEnter={() => {
                  setHot(i)
                  onPreview?.(o.value)
                }}
                onClick={() => close(o.value)}
              >
                <span className="dd-check">{o.value === value ? <Icon name="square" size={10} /> : null}</span>
                {o.label}
              </button>
            </div>
          ))}
        </div>
      ) : null}
    </>
  )
}
