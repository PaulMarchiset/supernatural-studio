// Poignée de redimensionnement d'un panneau latéral (largeur mémorisée).

import { useState } from 'react'

/** `edge` : bord du panneau où se trouve la poignée. Double-clic = largeur par défaut. */
export function Splitter({
  edge,
  width,
  onChange,
  min,
  max,
  initial,
}: {
  edge: 'left' | 'right'
  width: number
  onChange: (w: number) => void
  min: number
  max: number
  initial: number
}) {
  const [active, setActive] = useState(false)
  return (
    <div
      className={`splitter ${edge}${active ? ' active' : ''}`}
      onDoubleClick={() => onChange(initial)}
      onPointerDown={(e) => {
        e.preventDefault()
        ;(e.target as Element).setPointerCapture(e.pointerId)
        setActive(true)
        const x0 = e.clientX
        const w0 = width
        const move = (ev: PointerEvent) => {
          const dx = ev.clientX - x0
          onChange(Math.min(max, Math.max(min, edge === 'right' ? w0 + dx : w0 - dx)))
        }
        const up = () => {
          setActive(false)
          window.removeEventListener('pointermove', move)
          window.removeEventListener('pointerup', up)
        }
        window.addEventListener('pointermove', move)
        window.addEventListener('pointerup', up)
      }}
    />
  )
}
