// Sélecteur de couleur en OKLCh (luminosité, chroma, teinte perceptuelles),
// avec réduction de chroma automatique quand la couleur sort du gamut sRGB.

import { useEffect, useRef, useState } from 'react'

import { hexToOklch, oklchToHex, type OKLCh } from '../../lib/color'
import { Row } from './fields'

const MAX_C = 0.37

function track(fn: (t: number) => string, n = 24): string {
  const stops = Array.from({ length: n + 1 }, (_, i) => fn(i / n))
  return `linear-gradient(to right, ${stops.join(', ')})`
}

interface PickerProps {
  value: string
  onChange: (hex: string) => void
}

export function OklchPicker({ value, onChange }: PickerProps) {
  // On garde l'OKLCh localement : passer par l'hex perdrait la teinte des gris.
  const [lch, setLch] = useState<OKLCh>(() => hexToOklch(value))
  const last = useRef(value)
  useEffect(() => {
    if (value !== last.current) {
      setLch(hexToOklch(value))
      last.current = value
    }
  }, [value])

  const update = (next: OKLCh) => {
    setLch(next)
    const { hex } = oklchToHex(next)
    last.current = hex
    onChange(hex)
  }
  const { clipped } = oklchToHex(lch)
  const [L, C, H] = lch

  return (
    <div className="oklch">
      <div className="oklch-row">
        <span>L</span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.001}
          value={L}
          style={{ background: track((t) => oklchToHex([t, C, H]).hex) }}
          onChange={(e) => update([Number(e.target.value), C, H])}
        />
        <span className="num-small">{(L * 100).toFixed(0)}</span>
      </div>
      <div className="oklch-row">
        <span>C</span>
        <input
          type="range"
          min={0}
          max={MAX_C}
          step={0.001}
          value={C}
          style={{ background: track((t) => oklchToHex([L, t * MAX_C, H]).hex) }}
          onChange={(e) => update([L, Number(e.target.value), H])}
        />
        <span className="num-small">{C.toFixed(3)}</span>
      </div>
      <div className="oklch-row">
        <span>H</span>
        <input
          type="range"
          min={0}
          max={360}
          step={0.5}
          value={H}
          style={{ background: track((t) => oklchToHex([L, Math.max(C, 0.08), t * 360]).hex, 36) }}
          onChange={(e) => update([L, C, Number(e.target.value)])}
        />
        <span className="num-small">{H.toFixed(0)}°</span>
      </div>
      <div className="oklch-row">
        <input
          className="hex"
          defaultValue={value}
          key={value}
          onBlur={(e) => /^#?[0-9a-f]{6}$/i.test(e.target.value) && update(hexToOklch(e.target.value.startsWith('#') ? e.target.value : `#${e.target.value}`))}
          onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
        />
        {clipped ? <span className="warn" title="Hors gamut sRGB : chroma réduite">hors gamut</span> : null}
      </div>
    </div>
  )
}

interface FieldProps {
  label: string
  value: string
  onChange: (hex: string) => void
  trailing?: React.ReactNode
}

export function ColorField({ label, value, onChange, trailing }: FieldProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Row label={label} trailing={trailing}>
        <button className={`color-btn${open ? ' on' : ''}`} onClick={() => setOpen(!open)}>
          <span className="swatch" style={{ background: value }} />
          <span className="hex-label">{value}</span>
        </button>
      </Row>
      {open ? <OklchPicker value={value} onChange={onChange} /> : null}
    </>
  )
}
