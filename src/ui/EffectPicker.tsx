// Choix d'un effet : un seul panneau, sans sous-menu. En haut la recherche et
// les entrées spéciales (région, groupe) en icônes ; dessous, tous les effets
// visibles d'un coup, rangés par catégorie (un clic = l'effet ajouté), puis
// les préréglages. En tapant : liste filtrée (sans tenir compte des accents,
// préréglages compris), ↑ ↓ Entrée.

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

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

/** Entrée du choix : un effet, ou un préréglage d'un effet. */
interface Entry {
  key: string
  effectId: string
  presetId?: string
  name: string
  sub: string
  description?: string
}

export function EffectPicker({
  disabled,
  onPick,
  extras = [],
}: {
  disabled: boolean
  /** Effet choisi, avec ses réglages par défaut ou ceux d'un préréglage. */
  onPick: (id: string, presetId?: string) => void
  extras?: PickerExtra[]
}) {
  const { effects, presets } = useServices()
  useSyncExternalStore(presets.subscribe, presets.version)
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [cursor, setCursor] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)

  const all = effects.list()
  const byCat = useMemo(() => {
    const m = new Map<string, EffectDefinition[]>()
    for (const e of all) m.set(e.category, [...(m.get(e.category) ?? []), e])
    return m
  }, [all])
  const presetList = presets.list()
  const results = useMemo((): Entry[] => {
    const q = fold(query.trim())
    if (!q) return []
    const fx: Entry[] = all
      .filter((e) => fold(`${e.name} ${e.category} ${e.description ?? ''}`).includes(q))
      .map((e) => ({ key: e.id, effectId: e.id, name: e.name, sub: e.category, description: e.description }))
    const pr: Entry[] = presetList
      .filter((p) => fold(`${p.name} ${effects.get(p.effectId)?.name ?? ''}`).includes(q) && effects.get(p.effectId))
      .map((p) => ({ key: p.id, effectId: p.effectId, presetId: p.id, name: p.name, sub: effects.get(p.effectId)!.name }))
    return [...fx, ...pr]
  }, [all, query, presetList, effects])
  const usablePresets = presetList.filter((p) => effects.get(p.effectId))

  const close = () => {
    setOpen(false)
    setQuery('')
    setCursor(0)
  }
  const pick = (id: string, presetId?: string) => {
    close()
    onPick(id, presetId)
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
          <div className="picker-head">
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
                if (e.key === 'Enter') {
                  const r = results[Math.min(cursor, results.length - 1)]
                  pick(r.effectId, r.presetId)
                }
              }}
            />
            {/* Entrées spéciales : en icônes, à côté de la recherche. */}
            {extras.map((x) => (
              <button
                key={x.label}
                className="icon-btn picker-extra-btn"
                title={x.label}
                onClick={() => {
                  close()
                  x.run()
                }}
              >
                <Icon name={x.icon} size={16} />
              </button>
            ))}
          </div>
          {query.trim() ? (
            <div className="picker-list">
              {results.length === 0 ? <div className="picker-empty">—</div> : null}
              {results.map((e, i) => (
                <button
                  key={e.key}
                  className={`picker-item${i === cursor ? ' hot' : ''}`}
                  title={e.description}
                  onPointerEnter={() => setCursor(i)}
                  onClick={() => pick(e.effectId, e.presetId)}
                >
                  <span className={e.presetId ? 'picker-extra' : undefined}>
                    {e.presetId ? <Icon name="preset" size={12} /> : null}
                    {e.name}
                  </span>
                  <small>{e.sub}</small>
                </button>
              ))}
            </div>
          ) : (
            <div className="picker-grid">
              {[...byCat].map(([c, list]) => (
                <section key={c} className="picker-cat">
                  <h4>{c}</h4>
                  {list.map((e) => (
                    <button key={e.id} className="picker-item" title={e.description} onClick={() => pick(e.id)}>
                      <span>{e.name}</span>
                    </button>
                  ))}
                </section>
              ))}
              {usablePresets.length ? (
                <section className="picker-cat">
                  <h4>Préréglages</h4>
                  {usablePresets.map((p) => (
                    <button key={p.id} className="picker-item" title={effects.get(p.effectId)!.name} onClick={() => pick(p.effectId, p.id)}>
                      <span className="picker-extra">
                        <Icon name="preset" size={12} />
                        {p.name}
                      </span>
                    </button>
                  ))}
                </section>
              ) : null}
            </div>
          )}
        </div>
      ) : null}
    </div>
  )
}
