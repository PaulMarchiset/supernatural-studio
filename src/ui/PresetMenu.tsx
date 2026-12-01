// Préréglages d'un calque d'effet (bouton de l'en-tête des réglages) :
// la liste de ceux de cet effet (clic = appliquer, corbeille = supprimer) et,
// en bas, enregistrer les réglages actuels sous un nom.

import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

import { applyPreset, presetsFor } from '../document/presets'
import type { EffectLayer } from '../document/types'
import { Icon } from './icons'
import { useServices } from './services'

export function PresetButton({ layer }: { layer: EffectLayer }) {
  const { presets, store, session } = useServices()
  useSyncExternalStore(presets.subscribe, presets.version)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const list = presetsFor(presets.list(), layer.effectId)

  useEffect(() => {
    if (!open) return
    const down = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false)
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false)
    window.addEventListener('pointerdown', down, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key)
    }
  }, [open])

  const save = () => {
    const n = name.trim()
    if (!n) return
    presets.save(layer, n)
    setName('')
    session.setStatus(`Préréglage enregistré : ${n}`)
  }

  return (
    <div className="preset-wrap" ref={ref}>
      <button className={`icon-btn tiny${open ? ' on' : ''}`} title="Préréglages" onClick={() => setOpen(!open)}>
        <Icon name="preset" size={14} />
      </button>
      {open ? (
        <div className="preset-menu">
          {list.length ? (
            list.map((p) => (
              <div key={p.id} className="preset-item">
                <button
                  className="preset-apply"
                  title="Appliquer"
                  onClick={() => {
                    store.apply(`Préréglage ${p.name}`, (proj) => applyPreset(proj, layer.id, p))
                    setOpen(false)
                  }}
                >
                  {p.name}
                </button>
                <button className="icon-btn tiny" title="Supprimer" onClick={() => presets.remove(p.id)}>
                  <Icon name="trash" size={12} />
                </button>
              </div>
            ))
          ) : (
            <div className="preset-empty">—</div>
          )}
          <div className="preset-save">
            <input
              className="text"
              placeholder="Nom"
              value={name}
              autoFocus
              maxLength={60}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && save()}
            />
            <button className="icon-btn" title="Enregistrer les réglages actuels" disabled={!name.trim()} onClick={save}>
              <Icon name="plus" size={14} />
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
