// Choix d'un effet : recherche en haut, catégories avec sous-menus.
// En tapant : liste filtrée (sans tenir compte des accents), ↑ ↓ Entrée.

import { useEffect, useMemo, useRef, useState } from 'react'

import type { EffectDefinition } from '../effects/contract'
import { OPEN_EFFECT_PICKER, isTextEntry } from './events'
import { Icon } from './icons'
import { useServices } from './services'

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()

export interface PickerExtra {
  label: string
  icon: string
  run: () => void
}

/** Bouton « + » : effets par catégorie, et en tête des entrées spéciales (région, groupe). */
export function EffectPicker({ disabled, onPick, extras = [] }: { disabled: boolean; onPick: (id: string) => void; extras?: PickerExtra[] }) {
  const { effects } = useServices()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [cat, setCat] = useState<string | null>(null)
  const [cursor, setCursor] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)

  const all = effects.list()
  const byCat = useMemo(() => {
    const m = new Map<string, EffectDefinition[]>()
    for (const e of all) m.set(e.category, [...(m.get(e.category) ?? []), e])
    return m
  }, [all])
  const results = useMemo(() => {
    const q = fold(query.trim())
    if (!q) return []
    return all.filter((e) => fold(`${e.name} ${e.category} ${e.description ?? ''}`).includes(q))
  }, [all, query])

  const close = () => {
    setOpen(false)
    setQuery('')
    setCat(null)
    setCursor(0)
  }
  const pick = (id: string) => {
    close()
    onPick(id)
  }

  // Maj+A (comme Blender), ou l'entrée du menu Calque, ouvre la recherche.
  useEffect(() => {
    if (disabled) return
    const onKey = (e: KeyboardEvent) => {
      // e.key (la lettre tapée) et non e.code (position QWERTY) : marche en AZERTY.
      if (e.defaultPrevented || !e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.key.toLowerCase() !== 'a') return
      if (isTextEntry()) return
      e.preventDefault()
      setOpen(true)
    }
    const onEvent = () => setOpen(true)
    window.addEventListener('keydown', onKey)
    window.addEventListener(OPEN_EFFECT_PICKER, onEvent)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener(OPEN_EFFECT_PICKER, onEvent)
    }
  }, [disabled])

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) close()
    }
    window.addEventListener('pointerdown', onDown)
    return () => window.removeEventListener('pointerdown', onDown)
  }, [open])

  return (
    <div className="picker-wrap" ref={rootRef}>
      <button className={`icon-btn add-icon${open ? ' on' : ''}`} disabled={disabled} onClick={() => (open ? close() : setOpen(true))} title="Ajouter  Maj+A">
        <Icon name="plus" size={18} />
      </button>
      {open ? (
        <div className="picker">
          <input
            className="picker-search"
            autoFocus
            placeholder="Rechercher"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setCursor(0)
            }}
            onKeyDown={(e) => {
              if (e.key === 'Escape') close()
              if (!results.length) return
              if (e.key === 'ArrowDown') {
                e.preventDefault()
                setCursor((c) => Math.min(results.length - 1, c + 1))
              }
              if (e.key === 'ArrowUp') {
                e.preventDefault()
                setCursor((c) => Math.max(0, c - 1))
              }
              if (e.key === 'Enter') pick(results[Math.min(cursor, results.length - 1)].id)
            }}
          />
          {query.trim() ? (
            <div className="picker-list">
              {results.length === 0 ? <div className="picker-empty">—</div> : null}
              {results.map((e, i) => (
                <button
                  key={e.id}
                  className={`picker-item${i === cursor ? ' hot' : ''}`}
                  title={e.description}
                  onPointerEnter={() => setCursor(i)}
                  onClick={() => pick(e.id)}
                >
                  <span>{e.name}</span>
                  <small>{e.category}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="picker-list">
              {extras.map((x) => (
                <button
                  key={x.label}
                  className="picker-item"
                  onPointerEnter={() => setCat(null)}
                  onClick={() => {
                    close()
                    x.run()
                  }}
                >
                  <span className="picker-extra">
                    <Icon name={x.icon} size={14} />
                    {x.label}
                  </span>
                </button>
              ))}
              {extras.length ? <div className="dd-sep" /> : null}
              {[...byCat].map(([c, list]) => (
                <div key={c} className="picker-cat-wrap" onPointerEnter={() => setCat(c)}>
                  <button className={`picker-item${cat === c ? ' hot' : ''}`} onClick={() => setCat(c)}>
                    <span>{c}</span>
                    <Icon name="chevron-right" size={14} />
                  </button>
                  {cat === c ? (
                    <div className="picker-sub">
                      {list.map((e) => (
                        <button key={e.id} className="picker-item" title={e.description} onClick={() => pick(e.id)}>
                          <span>{e.name}</span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
