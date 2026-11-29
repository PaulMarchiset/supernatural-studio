// Palette (couleurs éditées en OKLCh) et dégradé. Le libellé vient de la Row.

import { useState } from 'react'

import type { GradientStop, PaletteParam } from '../../document/params'
import { hexToOklch } from '../../lib/color'
import { Icon } from '../icons'
import { OklchPicker } from './ColorPicker'
import { Scrub } from './fields'

export function PaletteField({ schema, value, onChange }: { schema: PaletteParam; value: string[]; onChange: (v: string[]) => void }) {
  const [sel, setSel] = useState(0)
  const max = schema.maxItems ?? 16
  const min = schema.minItems ?? 1
  const i = Math.min(sel, value.length - 1)
  const set = (k: number, hex: string) => onChange(value.map((c, j) => (j === k ? hex : c)))
  return (
    <div className="palette-field">
      <div className="palette">
        {value.map((c, k) => (
          <button key={k} className={`swatch${k === i ? ' selected' : ''}`} style={{ background: c }} onClick={() => setSel(k)} title={c} />
        ))}
        <button className="icon-btn tiny" disabled={value.length >= max} title="Ajouter" onClick={() => (onChange([...value, value[i] ?? '#808080']), setSel(value.length))}>
          <Icon name="plus" size={14} />
        </button>
        <button className="icon-btn tiny" disabled={value.length <= min} title="Retirer" onClick={() => onChange(value.filter((_, k) => k !== i))}>
          <Icon name="minus" size={14} />
        </button>
        <button
          className="icon-btn tiny"
          title="Trier par luminosité"
          onClick={() => onChange([...value].sort((a, b) => hexToOklch(a)[0] - hexToOklch(b)[0]))}
        >
          <Icon name="move-vertical" size={14} />
        </button>
      </div>
      {value[i] ? <OklchPicker value={value[i]} onChange={(hex) => set(i, hex)} /> : null}
    </div>
  )
}

export function GradientField({ value, onChange }: { value: GradientStop[]; onChange: (v: GradientStop[]) => void }) {
  const [sel, setSel] = useState(0)
  const sorted = [...value].sort((a, b) => a.pos - b.pos)
  const css = `linear-gradient(to right, ${sorted.map((s) => `${s.color} ${s.pos * 100}%`).join(', ')})`
  const i = Math.min(sel, value.length - 1)
  const update = (k: number, patch: Partial<GradientStop>) => onChange(value.map((s, j) => (j === k ? { ...s, ...patch } : s)))
  return (
    <div className="palette-field">
      <div className="gradient-bar" style={{ background: css }}>
        {value.map((s, k) => (
          <button key={k} className={`stop${k === i ? ' selected' : ''}`} style={{ left: `${s.pos * 100}%`, background: s.color }} onClick={() => setSel(k)} />
        ))}
      </div>
      {value[i] ? (
        <>
          <div className="pair">
            <Scrub
              schema={{ type: 'number', label: '', default: 0.5, min: 0, max: 1, step: 0.001 }}
              value={value[i].pos}
              onChange={(pos) => update(i, { pos })}
            />
            <button className="icon-btn tiny" title="Ajouter" onClick={() => (onChange([...value, { pos: 0.5, color: value[i].color }]), setSel(value.length))}>
              <Icon name="plus" size={14} />
            </button>
            <button className="icon-btn tiny" title="Retirer" disabled={value.length <= 2} onClick={() => onChange(value.filter((_, k) => k !== i))}>
              <Icon name="minus" size={14} />
            </button>
          </div>
          <OklchPicker value={value[i].color} onChange={(color) => update(i, { color })} />
        </>
      ) : null}
    </div>
  )
}
