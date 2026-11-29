// Contrôles de base, tous sur la même grille : libellé | contrôle | ◆.
// Hauteurs fixes (28 px) pour que tout s'aligne.

import { useRef, useState } from 'react'

import type { NumberParam } from '../../document/params'
import { Dropdown } from './Dropdown'

/** Une ligne de réglage. `label` double-cliqué = valeur par défaut. */
export function Row({
  label,
  help,
  onReset,
  children,
  trailing,
  wide,
}: {
  label: string
  help?: string
  onReset?: () => void
  children: React.ReactNode
  trailing?: React.ReactNode
  /** Le contrôle occupe toute la largeur sous le libellé (palette, dégradé…). */
  wide?: boolean
}) {
  return (
    <div className={`row${wide ? ' wide' : ''}`} title={help}>
      <span className="row-label" onDoubleClick={onReset}>
        {label}
      </span>
      <div className="row-control">{children}</div>
      <div className="row-trailing">{trailing}</div>
    </div>
  )
}

const toT = (s: NumberParam, v: number) => {
  if (s.scale === 'log' && s.min > 0) return Math.log(v / s.min) / Math.log(s.max / s.min)
  return (v - s.min) / (s.max - s.min)
}
const fromT = (s: NumberParam, t: number) => {
  t = Math.min(1, Math.max(0, t))
  if (s.scale === 'log' && s.min > 0) return s.min * (s.max / s.min) ** t
  return s.min + t * (s.max - s.min)
}

function formatNumber(v: number, s: NumberParam): string {
  if (s.type === 'int') return String(Math.round(v))
  const step = s.step ?? 0.01
  const d = Math.max(0, Math.min(3, Math.ceil(-Math.log10(step))))
  return v.toFixed(d)
}

function quantize(v: number, s: NumberParam): number {
  if (s.type === 'int') return Math.round(v)
  const step = s.step ?? 0
  const q = step > 0 ? Math.round(v / step) * step : v
  return Number(q.toFixed(6))
}

/**
 * Curseur « barre » : glisser n'importe où pour changer (Maj = précis),
 * cliquer sans glisser pour saisir une valeur, flèches ↑ ↓ au clavier.
 */
export function Scrub({ schema, value, onChange }: { schema: NumberParam; value: number; onChange: (v: number) => void }) {
  const ref = useRef<HTMLDivElement>(null)
  const [editing, setEditing] = useState(false)
  const t = Math.min(1, Math.max(0, toT(schema, value)))
  // Plage centrée sur 0 (ex. -100…100) : la barre part du milieu.
  const bipolar = schema.min < 0 && schema.max > 0 && schema.scale !== 'log'
  const t0 = bipolar ? toT(schema, 0) : 0
  const left = Math.min(t, t0)
  const width = Math.abs(t - t0)

  if (editing) {
    return (
      <input
        className="scrub-input"
        autoFocus
        defaultValue={formatNumber(value, schema)}
        onFocus={(e) => e.target.select()}
        onBlur={(e) => {
          setEditing(false)
          const v = Number.parseFloat(e.target.value.replace(',', '.'))
          if (Number.isFinite(v)) onChange(quantize(v, schema))
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') setEditing(false)
        }}
      />
    )
  }

  return (
    <div
      ref={ref}
      className="scrub"
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown' && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
        e.preventDefault()
        const dir = e.key === 'ArrowUp' || e.key === 'ArrowRight' ? 1 : -1
        const step = (schema.step ?? (schema.max - schema.min) / 100) * (e.shiftKey ? 10 : 1)
        onChange(quantize(Math.min(schema.max, Math.max(schema.min, value + dir * step)), schema))
      }}
      onPointerDown={(e) => {
        if (e.button !== 0) return
        const el = ref.current!
        el.setPointerCapture(e.pointerId)
        const w = el.getBoundingClientRect().width
        const x0 = e.clientX
        const tStart = t
        let moved = false
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - x0
          if (!moved && Math.abs(dx) < 3) return
          moved = true
          const k = ev.shiftKey ? 0.1 : 1
          onChange(quantize(fromT(schema, tStart + (dx / w) * k), schema))
        }
        const up = () => {
          el.removeEventListener('pointermove', move)
          el.removeEventListener('pointerup', up)
          if (!moved) setEditing(true)
        }
        el.addEventListener('pointermove', move)
        el.addEventListener('pointerup', up)
      }}
    >
      <div className="scrub-fill" style={{ left: `${left * 100}%`, width: `${width * 100}%` }} />
      <span className="scrub-value">
        {formatNumber(value, schema)}
      </span>
    </div>
  )
}

/** Case carrée on/off. */
export function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return (
    <button className={`toggle${value ? ' on' : ''}`} role="switch" aria-checked={value} onClick={() => onChange(!value)}>
      <span />
    </button>
  )
}

/** Choix parmi des options : segments si ≤ 3 options courtes, sinon menu. */
export function Choice({ value, options, onChange }: { value: string; options: { value: string; label: string }[]; onChange: (v: string) => void }) {
  if (options.length <= 3 && options.every((o) => o.label.length <= 10)) {
    return (
      <div className="segments">
        {options.map((o) => (
          <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
            {o.label}
          </button>
        ))}
      </div>
    )
  }
  return <Dropdown value={value} options={options} onChange={onChange} />
}
