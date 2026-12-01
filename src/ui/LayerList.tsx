// Calques : le haut de la liste est le haut de la pile. Les médias (photos,
// RAW, vidéos) sont des calques comme les effets : un effet s'applique à tout
// ce qui est en dessous de lui.
// Glisser-déposer au pointeur (le glisser-déposer HTML est bloqué par Tauri
// sous Windows) : au-dessus / en dessous d'un calque, ou DANS un groupe.

import { useRef, useState } from 'react'

import { valueAt } from '../document/animation'
import {
  addLayerNear,
  createEffectLayer,
  createGroupLayer,
  createRegion,
  duplicateLayer,
  groupLayer,
  moveLayer,
  locateLayer,
  removeLayer,
  reparentLayer,
  setGroupCollapsed,
  setLayerProps,
} from '../document/ops'
import { hasMedia } from '../document/media'
import { BLEND_LABELS, type Layer } from '../document/types'
import { ContextMenu } from './ContextMenu'
import { EffectPicker } from './EffectPicker'
import { Icon } from './icons'
import { useProject, useRendererTick, useServices, useSession } from './services'

/** Retrait d'un niveau de groupe (px). */
const INDENT = 14

interface RowActions {
  duplicate(id: string): void
  remove(id: string): void
  group(id: string): void
  move(id: string, delta: number): void
}

interface DropTarget {
  parentId: string | null
  /** Index dans le tableau du parent (0 = bas de la pile). */
  index: number
  /** Groupe dans lequel on dépose (surligné), sinon ligne d'insertion. */
  into?: string
  /** Position de la ligne d'insertion (px, relative à la liste) et retrait. */
  lineY?: number
  depth?: number
}

function Row({
  layer,
  depth,
  parentId,
  index,
  dragging,
  dropInto,
  onDragStart,
  act,
}: {
  layer: Layer
  depth: number
  parentId: string | null
  index: number
  dragging: string | null
  dropInto: string | null
  onDragStart: (e: React.PointerEvent, id: string) => void
  act: RowActions
}) {
  const { store, session, effects, renderer, actions } = useServices()
  const active = useSession((s) => s.activeLayerId === layer.id)
  const time = useSession((s) => s.time)
  useRendererTick()
  const error = renderer.layerErrors().get(layer.id)
  const missing = useSession((s) => s.missingMedia.some((m) => m.layerId === layer.id))
  const [renaming, setRenaming] = useState(false)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  // Média : l'icône dit le type, le nom est celui du fichier.
  const kind =
    layer.kind === 'effect' ? (effects.get(layer.effectId)?.name ?? layer.effectId) : layer.kind === 'media' ? layer.name : layer.maskId ? 'Région' : 'Groupe'
  const icon =
    layer.kind === 'group' ? (layer.maskId ? 'square-dashed' : 'folder') : layer.kind === 'media' ? (layer.media.kind === 'video' ? 'film' : 'image') : 'layers'
  const opacity = Math.round(Number(valueAt(layer.opacity, time)) * 100)
  // Seulement ce qui apporte une information : le type si le calque a été
  // renommé, la fusion et l'opacité si elles ne sont pas par défaut.
  const meta = [kind !== layer.name ? kind : null, layer.blend !== 'normal' ? BLEND_LABELS[layer.blend] : null, opacity < 100 ? `${opacity}%` : null]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <div
        className={`layer-row${active ? ' active' : ''}${dragging === layer.id ? ' dragging' : ''}${dropInto === layer.id ? ' drop-into' : ''}${layer.visible ? '' : ' hidden-layer'}`}
        data-row
        data-id={layer.id}
        data-parent={parentId ?? ''}
        data-index={index}
        data-group={layer.kind === 'group' ? '1' : ''}
        data-depth={depth}
        onPointerDown={(e) => onDragStart(e, layer.id)}
        onContextMenu={(e) => {
          e.preventDefault()
          session.update({ activeLayerId: layer.id })
          setMenu({ x: e.clientX, y: e.clientY })
        }}
        title={error ?? undefined}
      >
        {/* Les yeux forment une colonne à gauche ; seul le nom est décalé dans un groupe. */}
        <button
          className="icon-btn tiny"
          title={layer.visible ? 'Masquer' : 'Afficher'}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => store.apply('Visibilité', (p) => setLayerProps(p, layer.id, { visible: !layer.visible }))}
        >
          <Icon name={layer.visible ? 'eye' : 'eye-off'} size={14} />
        </button>
        {depth > 0 ? <span className="indent" style={{ width: depth * INDENT }} /> : null}
        {layer.kind === 'group' ? (
          <button
            className="icon-btn tiny"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => store.apply('Replier le groupe', (p) => setGroupCollapsed(p, layer.id, !layer.collapsed))}
          >
            <Icon name={layer.collapsed ? 'chevron-right' : 'chevron-down'} size={14} />
          </button>
        ) : null}
        <Icon name={icon} size={14} className="layer-kind" />
        <div className="layer-text">
          {renaming ? (
            <input
              autoFocus
              defaultValue={layer.name}
              onPointerDown={(e) => e.stopPropagation()}
              onBlur={(e) => (setRenaming(false), store.apply('Renommer', (p) => setLayerProps(p, layer.id, { name: e.target.value || layer.name })))}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === 'Escape') && (e.target as HTMLInputElement).blur()}
            />
          ) : (
            <span className="layer-name" onDoubleClick={() => setRenaming(true)}>
              {layer.name}
            </span>
          )}
          {meta && !renaming ? <span className="layer-meta">{meta}</span> : null}
        </div>
        {layer.maskId && layer.kind !== 'group' ? <Icon name="square-dashed" size={14} className="layer-flag" /> : null}
        {missing ? (
          <button
            className="icon-btn tiny missing-flag"
            title="Média introuvable · retrouver"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => actions.showMissing()}
          >
            <Icon name="alert" size={14} />
          </button>
        ) : error ? (
          <span className="err-flag">!</span>
        ) : null}
        {/* Actions au survol (et dans le menu du clic droit). */}
        <div className="row-actions" onPointerDown={(e) => e.stopPropagation()}>
          <button className="icon-btn tiny" title="Dupliquer  Ctrl+J" onClick={() => act.duplicate(layer.id)}>
            <Icon name="copy" size={14} />
          </button>
          <button className="icon-btn tiny" title="Supprimer  Suppr" onClick={() => act.remove(layer.id)}>
            <Icon name="trash" size={14} />
          </button>
        </div>
      </div>
      {menu ? (
        <ContextMenu
          x={menu.x}
          y={menu.y}
          onClose={() => setMenu(null)}
          items={[
            { label: 'Renommer', run: () => setRenaming(true) },
            ...(layer.kind === 'media' ? [{ label: 'Remplacer le média…', icon: 'swap', run: () => void actions.replaceMedia(layer.id) }] : []),
            { label: 'Dupliquer', icon: 'copy', shortcut: 'Ctrl+J', run: () => act.duplicate(layer.id) },
            { label: 'Grouper', icon: 'folder', shortcut: 'Ctrl+G', run: () => act.group(layer.id) },
            {
              label: layer.visible ? 'Masquer' : 'Afficher',
              icon: layer.visible ? 'eye-off' : 'eye',
              run: () => store.apply('Visibilité', (p) => setLayerProps(p, layer.id, { visible: !layer.visible })),
            },
            'sep',
            { label: 'Monter', shortcut: 'Ctrl+]', run: () => act.move(layer.id, 1) },
            { label: 'Descendre', shortcut: 'Ctrl+[', run: () => act.move(layer.id, -1) },
            'sep',
            { label: 'Supprimer', icon: 'trash', shortcut: 'Suppr', danger: true, run: () => act.remove(layer.id) },
          ]}
        />
      ) : null}
      {layer.kind === 'group' && !layer.collapsed
        ? layer.children
            .map((c, i) => ({ c, i }))
            .reverse()
            .map(({ c, i }) => (
              <Row
                key={c.id}
                layer={c}
                depth={depth + 1}
                parentId={layer.id}
                index={i}
                dragging={dragging}
                dropInto={dropInto}
                onDragStart={onDragStart}
                act={act}
              />
            ))
        : null}
    </>
  )
}

export function LayerList() {
  const { store, session, effects, tools, actions, presets } = useServices()
  const layers = useProject((p) => p.layers)
  const noSource = !useProject(hasMedia)
  const canvas = useProject((p) => !!p.canvas)
  const activeId = useSession((s) => s.activeLayerId)
  const listRef = useRef<HTMLDivElement>(null)
  const [dragging, setDragging] = useState<string | null>(null)
  const [target, setTarget] = useState<DropTarget | null>(null)

  const add = (effectId: string, presetId?: string) => {
    const def = effects.get(effectId)
    if (!def) return
    const preset = presetId ? presets.list().find((p) => p.id === presetId) : undefined
    const params = preset ? { ...effects.defaults(effectId), ...structuredClone(preset.params) } : effects.defaults(effectId)
    const layer = createEffectLayer(effectId, preset ? preset.name : def.name, params)
    store.apply(`Ajouter ${def.name}`, (p) => addLayerNear(p, layer, activeId))
    // Effet avec son propre outil (pinceau de fluidité, centres…) : on le prend directement.
    const proj = store.get()
    const own = tools.list().find((t) => t.appliesTo?.(layer, proj) && !t.appliesTo(null, proj))
    session.update({ activeLayerId: layer.id, ...(own ? { activeToolId: own.id } : {}) })
  }

  const region = () => {
    let gid = ''
    store.apply('Nouvelle région', (p) => {
      const r = createRegion(p, activeId)
      gid = r.groupId
      return r.project
    })
    session.update({ activeLayerId: gid, ...(tools.get('select-rect') ? { activeToolId: 'select-rect' } : {}) })
  }

  /** Groupe le calque donné, ou crée un groupe vide (null). */
  const group = (id: string | null) => {
    if (id) {
      let gid = ''
      store.apply('Grouper', (p) => {
        const r = groupLayer(p, id)
        gid = r.groupId
        return r.project
      })
      if (gid) session.update({ activeLayerId: gid })
    } else {
      const g = createGroupLayer()
      store.apply('Nouveau groupe', (p) => addLayerNear(p, g, activeId))
      session.update({ activeLayerId: g.id })
    }
  }

  const act: RowActions = {
    duplicate: (id) => store.apply('Dupliquer', (p) => duplicateLayer(p, id)),
    remove: (id) => {
      store.apply('Supprimer le calque', (p) => removeLayer(p, id))
      if (session.get().activeLayerId === id) session.update({ activeLayerId: null })
    },
    group: (id) => group(id),
    move: (id, d) => store.apply(d > 0 ? 'Monter' : 'Descendre', (p) => moveLayer(p, id, d)),
  }

  /** Cible de dépôt sous le pointeur. */
  const targetAt = (clientY: number, dragId: string): DropTarget | null => {
    const list = listRef.current
    if (!list) return null
    const top = list.getBoundingClientRect().top - list.scrollTop
    const rows = [...list.querySelectorAll<HTMLElement>('[data-row]')]
    for (const el of rows) {
      const r = el.getBoundingClientRect()
      if (clientY < r.top || clientY >= r.bottom) continue
      const id = el.dataset.id!
      if (id === dragId) return null
      const parentId = el.dataset.parent || null
      const index = Number(el.dataset.index)
      const depth = Number(el.dataset.depth)
      const t = (clientY - r.top) / r.height
      if (el.dataset.group && t > 0.25 && t < 0.75) {
        const g = locateLayer(store.get().layers, id)?.siblings[index]
        return g?.kind === 'group' ? { parentId: id, index: g.children.length, into: id } : null
      }
      return t < 0.5
        ? { parentId, index: index + 1, lineY: r.top - top, depth }
        : { parentId, index, lineY: r.bottom - top, depth }
    }
    return null
  }

  const onDragStart = (e: React.PointerEvent, id: string) => {
    if (e.button !== 0) return
    const y0 = e.clientY
    let started = false
    let last: DropTarget | null = null
    const move = (ev: PointerEvent) => {
      if (!started && Math.abs(ev.clientY - y0) < 4) return
      if (!started) {
        started = true
        setDragging(id)
      }
      last = targetAt(ev.clientY, id)
      setTarget(last)
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setDragging(null)
      setTarget(null)
      if (!started) {
        session.update({ activeLayerId: id })
        return
      }
      const t = last
      if (!t) return
      store.apply('Déplacer le calque', (p) => {
        const from = locateLayer(p.layers, id)
        if (!from) return p
        let index = t.index
        // Le retrait du calque décale les index qui suivent dans le même parent.
        const sameParent = (from.parent?.id ?? null) === t.parentId
        if (sameParent && from.index < index) index--
        if (sameParent && from.index === index) return p
        return reparentLayer(p, id, t.parentId, index)
      })
      session.update({ activeLayerId: id })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  return (
    <div className="layers">
      <div className="panel-bar panel-head">
        <span className="panel-title">Calques</span>
        <span className="grow" />
        <button className="icon-btn add-icon" title="Ajouter un média  Ctrl+Maj+M" disabled={noSource && !canvas} onClick={() => void actions.addMedia()}>
          <Icon name="image-plus" size={18} />
        </button>
        <EffectPicker
          disabled={noSource}
          onPick={add}
          extras={[
            { label: 'Région', icon: 'square-dashed', run: region },
            { label: 'Groupe', icon: 'folder', run: () => group(null) },
          ]}
        />
      </div>
      {/* Clic dans le vide : aucun calque sélectionné (réglages du canevas). */}
      <div
        className={`layer-list${dragging ? ' is-dragging' : ''}`}
        ref={listRef}
        onClick={(e) => e.target === e.currentTarget && session.update({ activeLayerId: null })}
      >
        {layers
          .map((l, i) => ({ l, i }))
          .reverse()
          .map(({ l, i }) => (
            <Row
              key={l.id}
              layer={l}
              depth={0}
              parentId={null}
              index={i}
              dragging={dragging}
              dropInto={target?.into ?? null}
              onDragStart={onDragStart}
              act={act}
            />
          ))}
        {target && target.lineY !== undefined ? (
          <div className="drop-line" style={{ top: target.lineY - 1, left: 12 + 24 + (target.depth ?? 0) * INDENT }} />
        ) : null}
      </div>
    </div>
  )
}
