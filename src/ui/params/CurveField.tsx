// Éditeur de courbe de tons (paramètre `curve`) : carré quadrillé, diagonale
// de référence, courbe et points carrés. Clic sur la courbe = ajouter un point
// (et le glisser), glisser un point = le déplacer, double-clic = le retirer.

import { useRef, useState } from 'react'

import { addCurvePoint, curveEvaluator, moveCurvePoint, normalizeCurve, removeCurvePoint } from '../../document/curve'
import type { Vec2 } from '../../document/params'

const N = 100
/** Rayon de prise d'un point (unités du carré 0..100). */
const HIT = 5

const path = (pts: Vec2[]) => {
  const f = curveEvaluator(pts)
  let d = ''
  for (let i = 0; i <= 64; i++) {
    const x = i / 64
    d += `${i ? 'L' : 'M'}${(x * N).toFixed(2)} ${((1 - f(x)) * N).toFixed(2)}`
  }
  return d
}

export function CurveField({ value, onChange }: { value: unknown; onChange: (v: Vec2[]) => void }) {
  const ref = useRef<SVGSVGElement>(null)
  const pts = normalizeCurve(value)
  const [active, setActive] = useState<number | null>(null)

  const toCurve = (e: { clientX: number; clientY: number }): Vec2 => {
    const r = ref.current!.getBoundingClientRect()
    return [(e.clientX - r.left) / r.width, 1 - (e.clientY - r.top) / r.height]
  }

  const hit = (p: Vec2) => pts.findIndex(([x, y]) => Math.hypot((x - p[0]) * N, (y - p[1]) * N) <= HIT)

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const p = toCurve(e)
    let current = pts
    let index = hit(p)
    if (index < 0) {
      const r = addCurvePoint(pts, p[0])
      current = r.points
      index = r.index
      onChange(current)
    }
    setActive(index)
    const el = e.currentTarget
    el.setPointerCapture(e.pointerId)
    const move = (ev: PointerEvent) => {
      const q = toCurve(ev)
      current = moveCurvePoint(current, index, q[0], q[1])
      onChange(current)
    }
    const up = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', up)
      el.removeEventListener('pointercancel', up)
      setActive(null)
    }
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', up)
    el.addEventListener('pointercancel', up)
  }

  const onDoubleClick = (e: React.MouseEvent<SVGSVGElement>) => {
    const i = hit(toCurve(e))
    if (i >= 0) onChange(removeCurvePoint(pts, i))
  }

  return (
    <svg
      ref={ref}
      className="tone-field"
      viewBox={`0 0 ${N} ${N}`}
      preserveAspectRatio="none"
      onPointerDown={onPointerDown}
      onDoubleClick={onDoubleClick}
    >
      {[25, 50, 75].map((v) => (
        <g key={v} className="tone-grid">
          <line x1={v} y1={0} x2={v} y2={N} />
          <line x1={0} y1={v} x2={N} y2={v} />
        </g>
      ))}
      <line className="tone-diagonal" x1={0} y1={N} x2={N} y2={0} />
      <path className="tone-line" d={path(pts)} />
      {pts.map(([x, y], i) => (
        <rect key={i} className={`tone-point${i === active ? ' on' : ''}`} x={x * N - 2.5} y={(1 - y) * N - 2.5} width={5} height={5} />
      ))}
    </svg>
  )
}
