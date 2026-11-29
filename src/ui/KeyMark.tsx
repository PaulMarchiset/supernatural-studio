// Losange d'image-clé sur une piste de la timeline :
// - clic = aller à l'image-clé et la sélectionner (l'inspecteur montre et modifie ses valeurs) ;
// - Maj / Ctrl + clic = l'ajouter à la sélection ou l'en retirer ;
// - glisser = la déplacer dans le temps, avec toute la sélection si elle en fait
//   partie (calé sur les trames, une annulation) ;
// - double-clic = éditeur de courbe, appliquée à toute la sélection ;
// - clic droit = aller / courbe / supprimer.
// `ids` null : toutes les pistes du calque à cet instant (losange fusionné).

import { useState } from 'react'

import { moveKeys, removeLayerKeyframes, sameKey, toggleKey, type KeyRef } from '../document/keyframes'
import type { Ease } from '../document/types'
import { ContextMenu } from './ContextMenu'
import { CurveEditor } from './CurveEditor'
import { useProject, useServices, useSession } from './services'

export function KeyMark({
  t,
  layerId,
  ids,
  title,
  active,
  ease,
}: {
  t: number
  layerId: string
  ids: string[] | null
  title: string
  active: boolean
  /** Courbe commune (null : différentes selon les pistes). */
  ease: Ease | undefined | null
}) {
  const { store, session, playback } = useServices()
  const { duration, fps } = useProject((p) => p.timeline)
  const self: KeyRef = { t, ids }
  const selection = useSession((s) => (s.keySelection?.layerId === layerId ? s.keySelection.keys : null))
  const selected = !!selection?.some((k) => sameKey(k, self))
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [curve, setCurve] = useState<{ x: number; y: number; keys: KeyRef[] } | null>(null)
  const shape = ease === 'hold' ? ' hold' : ease ? ' eased' : ''

  /** Images-clés visées par une action sur ce losange : la sélection s'il en fait partie, sinon lui seul. */
  const targets = (): KeyRef[] => (selected && selection ? selection : [self])
  const select = (keys: KeyRef[]) => session.update({ keySelection: keys.length ? { layerId, keys } : null })

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    if (e.shiftKey || e.ctrlKey || e.metaKey) {
      select(toggleKey(selection ?? [], self))
      return
    }
    const track = e.currentTarget.parentElement!.getBoundingClientRect()
    const x0 = e.clientX
    const base = store.get()
    const keys = targets()
    if (!selected) select(keys)
    let moved = false
    let shift = 0
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return
      if (!moved) {
        moved = true
        store.begin(keys.length > 1 ? 'Déplacer les images-clés' : "Déplacer l'image-clé")
      }
      const raw = ((ev.clientX - x0) / Math.max(1, track.width)) * duration
      const want = Math.round((t + raw) * fps) / fps - t
      if (Math.abs(want - shift) < 1e-6) return
      // Toujours depuis l'état de départ : traverser une autre image-clé ne l'écrase pas.
      const r = moveKeys(base, layerId, keys, want, duration)
      shift = r.delta
      store.apply("Déplacer l'image-clé", () => r.project)
      playback.seek(t + shift)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) {
        store.commit()
        select(keys.map((k) => ({ ...k, t: k.t + shift })))
      } else {
        // Clic simple : cette image-clé seule, et on y va.
        select([self])
        playback.seek(t)
      }
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const openCurve = (x: number, y: number) => setCurve({ x, y, keys: targets() })

  return (
    <>
      <button
        className={`key${shape}${active ? ' on' : ''}${selected ? ' sel' : ''}`}
        style={{ left: `${(t / Math.max(duration, 1e-6)) * 100}%` }}
        title={title}
        onPointerDown={onPointerDown}
        onDoubleClick={(e) => openCurve(e.clientX, e.clientY - 8)}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY })
        }}
      />
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: "Aller à l'image-clé", run: () => playback.seek(t) },
            { label: 'Courbe…', shortcut: 'Double-clic', run: () => openCurve(menu.x, menu.y) },
            'sep',
            {
              label: selected && selection && selection.length > 1 ? 'Supprimer les images-clés' : "Supprimer l'image-clé",
              icon: 'trash',
              danger: true,
              run: () => {
                const keys = targets()
                store.apply("Supprimer l'image-clé", (p) => keys.reduce((q, k) => removeLayerKeyframes(q, layerId, k.t, k.ids), p))
                select([])
              },
            },
          ]}
        />
      ) : null}
      {curve ? <CurveEditor x={curve.x} y={curve.y} layerId={layerId} keys={curve.keys} onClose={() => setCurve(null)} /> : null}
    </>
  )
}
