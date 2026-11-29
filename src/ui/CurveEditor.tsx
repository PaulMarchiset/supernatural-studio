// Éditeur de courbe d'une ou plusieurs images-clés (chacune vers la suivante) : préréglages en
// vignettes, et Bézier libre avec deux poignées carrées à glisser. Valeurs en
// ordonnée au-delà du cadre = dépassement (élan).

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { EASE_PRESETS, normalizeEase, sameEase, toBezier, type EaseBezier } from '../document/ease'
import { keysEase, setKeysEase, type KeyRef } from '../document/keyframes'
import { findLayer } from '../document/ops'
import type { Ease } from '../document/types'
import { useProject, useServices } from './services'

const SIZE = 168
const PAD = 0.35 // marge verticale (en unités de valeur) pour voir le dépassement
const Y0 = -PAD
const Y1 = 1 + PAD

const sx = (x: number) => x * SIZE
const sy = (y: number) => ((Y1 - y) / (Y1 - Y0)) * SIZE

function curvePath(ease: Ease | undefined, w = SIZE, h = SIZE, y0 = Y0, y1 = Y1): string {
  const X = (x: number) => x * w
  const Y = (y: number) => ((y1 - y) / (y1 - y0)) * h
  if (ease === 'hold') return `M${X(0)} ${Y(0)} H${X(1)} V${Y(1)}`
  const b = toBezier(ease)!
  return `M${X(0)} ${Y(0)} C${X(b[0])} ${Y(b[1])} ${X(b[2])} ${Y(b[3])} ${X(1)} ${Y(1)}`
}

export function CurveEditor({ x, y, layerId, keys, onClose }: { x: number; y: number; layerId: string; keys: KeyRef[]; onClose: () => void }) {
  const { store } = useServices()
  const layer = useProject((p) => findLayer(p.layers, layerId))
  const ref = useRef<HTMLDivElement>(null)
  const svg = useRef<SVGSVGElement>(null)
  const [pos, setPos] = useState({ left: x, top: y })
  const current = layer ? keysEase(layer, keys) : undefined
  const mixed = current === null
  const ease = mixed ? undefined : current

  useLayoutEffect(() => {
    const r = ref.current?.getBoundingClientRect()
    if (!r) return
    setPos({ left: Math.max(4, Math.min(x, window.innerWidth - r.width - 4)), top: Math.max(4, Math.min(y - r.height, window.innerHeight - r.height - 4)) })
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
    return () => {
      window.removeEventListener('pointerdown', down, true)
      window.removeEventListener('keydown', key, true)
    }
  }, [onClose])

  const apply = (e: Ease | undefined) => store.apply("Courbe de l'image-clé", (p) => setKeysEase(p, layerId, keys, normalizeEase(e)))

  // Glisser une poignée : une seule annulation pour tout le geste.
  const drag = (which: 0 | 1) => (e: React.PointerEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const box = svg.current!.getBoundingClientRect()
    const start: EaseBezier = toBezier(ease) ?? [0.42, 0, 0.58, 1]
    store.begin("Courbe de l'image-clé")
    const move = (ev: PointerEvent) => {
      const px = Math.min(1, Math.max(0, (ev.clientX - box.left) / box.width))
      const py = Y1 - ((ev.clientY - box.top) / box.height) * (Y1 - Y0)
      const b: EaseBezier = [...start]
      b[which * 2] = Math.round(px * 100) / 100
      b[which * 2 + 1] = Math.round(py * 100) / 100
      store.apply("Courbe de l'image-clé", (p) => setKeysEase(p, layerId, keys, normalizeEase(b)))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      store.commit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const b = toBezier(ease)
  return (
    <div ref={ref} className="curve-editor" style={pos}>
      <div className="curve-presets">
        {EASE_PRESETS.map((p) => (
          <button key={p.id} className={!mixed && sameEase(ease, p.ease) ? 'on' : ''} title={p.label} onClick={() => apply(p.ease)}>
            <svg width="22" height="22" viewBox="-2 -2 26 26">
              <path d={curvePath(p.ease, 22, 22, -0.2, 1.2)} />
            </svg>
          </button>
        ))}
      </div>
      <svg ref={svg} className="curve-graph" width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <rect className="curve-frame" x={0} y={sy(1)} width={SIZE} height={sy(0) - sy(1)} />
        <path className="curve-line" d={curvePath(ease)} />
        {b ? (
          <>
            <line className="curve-arm" x1={sx(0)} y1={sy(0)} x2={sx(b[0])} y2={sy(b[1])} />
            <line className="curve-arm" x1={sx(1)} y1={sy(1)} x2={sx(b[2])} y2={sy(b[3])} />
            {[0, 1].map((i) => (
              <rect
                key={i}
                className="curve-handle"
                x={sx(b[i * 2]) - 5}
                y={sy(b[i * 2 + 1]) - 5}
                width={10}
                height={10}
                onPointerDown={drag(i as 0 | 1)}
              />
            ))}
          </>
        ) : null}
      </svg>
    </div>
  )
}
