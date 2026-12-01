// Opérations pures sur le projet : chaque fonction renvoie un nouveau projet
// (partage structurel, jamais de mutation). Utilisées par l'UI et les outils
// via store.apply(label, p => op(p, ...)).

import { uid } from '../lib/util'
import { writeSlot } from './animation'
import type { ParamValue } from './params'
import type { Asset, BlendMode, EffectLayer, GroupLayer, Layer, Mask, ParamSlot, Project } from './types'

// --- parcours ---------------------------------------------------------------

export function findLayer(layers: Layer[], id: string): Layer | undefined {
  for (const l of layers) {
    if (l.id === id) return l
    if (l.kind === 'group') {
      const f = findLayer(l.children, id)
      if (f) return f
    }
  }
  return undefined
}

/** Liste du parent contenant `id` et position, ou undefined. */
export function locateLayer(
  layers: Layer[],
  id: string,
  parent: GroupLayer | null = null,
): { parent: GroupLayer | null; siblings: Layer[]; index: number } | undefined {
  const index = layers.findIndex((l) => l.id === id)
  if (index >= 0) return { parent, siblings: layers, index }
  for (const l of layers) {
    if (l.kind === 'group') {
      const f = locateLayer(l.children, id, l)
      if (f) return f
    }
  }
  return undefined
}

export function flattenLayers(layers: Layer[]): Layer[] {
  return layers.flatMap((l) => (l.kind === 'group' ? [l, ...flattenLayers(l.children)] : [l]))
}

function mapLayers(layers: Layer[], fn: (l: Layer) => Layer): Layer[] {
  let changed = false
  const out = layers.map((l) => {
    let n = fn(l)
    if (n.kind === 'group') {
      const children = mapLayers(n.children, fn)
      if (children !== n.children) n = { ...n, children }
    }
    if (n !== l) changed = true
    return n
  })
  return changed ? out : layers
}

/** Remplace la liste `parentId` (null = racine) par le résultat de fn. */
function editSiblings(p: Project, parentId: string | null, fn: (list: Layer[]) => Layer[]): Project {
  if (parentId === null) return { ...p, layers: fn(p.layers) }
  return {
    ...p,
    layers: mapLayers(p.layers, (l) => (l.id === parentId && l.kind === 'group' ? { ...l, children: fn(l.children) } : l)),
  }
}

export function updateLayer(p: Project, id: string, fn: (l: Layer) => Layer): Project {
  const layers = mapLayers(p.layers, (l) => (l.id === id ? fn(l) : l))
  return layers === p.layers ? p : { ...p, layers }
}

// --- calques ----------------------------------------------------------------

export function createEffectLayer(effectId: string, name: string, params: Record<string, ParamValue>): EffectLayer {
  return {
    kind: 'effect',
    id: uid('layer'),
    name,
    visible: true,
    opacity: 1,
    blend: 'normal',
    maskId: null,
    maskInvert: false,
    effectId,
    params: { ...params },
  }
}

export function createGroupLayer(name = 'Groupe'): GroupLayer {
  return {
    kind: 'group',
    id: uid('group'),
    name,
    visible: true,
    opacity: 1,
    blend: 'normal',
    maskId: null,
    maskInvert: false,
    children: [],
    collapsed: false,
    isolate: true,
  }
}

/** Insère au-dessus de `aboveId` (même parent), ou en haut de la racine. */
export function insertLayer(p: Project, layer: Layer, aboveId?: string | null): Project {
  if (aboveId) {
    const loc = locateLayer(p.layers, aboveId)
    if (loc) {
      return editSiblings(p, loc.parent?.id ?? null, (list) => {
        const n = [...list]
        n.splice(loc.index + 1, 0, layer)
        return n
      })
    }
  }
  return { ...p, layers: [...p.layers, layer] }
}

export function removeLayer(p: Project, id: string): Project {
  const loc = locateLayer(p.layers, id)
  if (!loc) return p
  return editSiblings(p, loc.parent?.id ?? null, (list) => list.filter((l) => l.id !== id))
}

export function duplicateLayer(p: Project, id: string): Project {
  const l = findLayer(p.layers, id)
  if (!l) return p
  const clone = (x: Layer): Layer =>
    x.kind === 'group'
      ? { ...structuredClone(x), id: uid('group'), children: x.children.map(clone) }
      : { ...structuredClone(x), id: uid('layer') }
  return insertLayer(p, { ...clone(l), name: `${l.name} (copie)` }, id)
}

/** Déplace d'un cran dans sa liste : +1 = vers le haut de la pile. */
export function moveLayer(p: Project, id: string, delta: number): Project {
  const loc = locateLayer(p.layers, id)
  if (!loc) return p
  const to = Math.max(0, Math.min(loc.siblings.length - 1, loc.index + delta))
  if (to === loc.index) return p
  return editSiblings(p, loc.parent?.id ?? null, (list) => {
    const n = [...list]
    const [item] = n.splice(loc.index, 1)
    n.splice(to, 0, item)
    return n
  })
}

/** Déplace un calque vers un parent (null = racine) à un index donné. */
export function reparentLayer(p: Project, id: string, parentId: string | null, index: number): Project {
  const layer = findLayer(p.layers, id)
  if (!layer) return p
  if (parentId && (parentId === id || (layer.kind === 'group' && findLayer(layer.children, parentId)))) return p
  const without = removeLayer(p, id)
  return editSiblings(without, parentId, (list) => {
    const n = [...list]
    n.splice(Math.max(0, Math.min(n.length, index)), 0, layer)
    return n
  })
}

/** Place le calque dans un nouveau groupe, à sa position. */
export function groupLayer(p: Project, id: string): { project: Project; groupId: string } {
  const loc = locateLayer(p.layers, id)
  const layer = loc?.siblings[loc.index]
  if (!loc || !layer) return { project: p, groupId: '' }
  const group = { ...createGroupLayer(), children: [layer] }
  const project = editSiblings(p, loc.parent?.id ?? null, (list) => list.map((l) => (l.id === id ? group : l)))
  return { project, groupId: group.id }
}

/** Groupe isolé (ses effets ne touchent que son contenu) ou non. */
export function setGroupIsolate(p: Project, id: string, isolate: boolean): Project {
  return updateLayer(p, id, (l) => (l.kind === 'group' ? { ...l, isolate } : l))
}

export function setLayerProps(
  p: Project,
  id: string,
  props: Partial<Pick<Layer, 'name' | 'visible' | 'blend' | 'maskId' | 'maskInvert'>>,
): Project {
  return updateLayer(p, id, (l) => ({ ...l, ...props }) as Layer)
}

export function setBlend(p: Project, id: string, blend: BlendMode): Project {
  return setLayerProps(p, id, { blend })
}

export function setOpacity(p: Project, id: string, value: number, time: number): Project {
  return updateLayer(p, id, (l) => ({ ...l, opacity: writeSlot(l.opacity, time, value) as Layer['opacity'] }))
}

/** Écrit un paramètre (met à jour l'image-clé si le paramètre est animé). */
export function setParam(p: Project, id: string, key: string, value: ParamValue, time: number): Project {
  return updateLayer(p, id, (l) =>
    l.kind === 'effect' ? { ...l, params: { ...l.params, [key]: writeSlot(l.params[key], time, value) } } : l,
  )
}

/** Remplace le slot brut (statique ou animé) d'un paramètre. */
export function setParamSlot(p: Project, id: string, key: string, slot: ParamSlot): Project {
  return updateLayer(p, id, (l) => (l.kind === 'effect' ? { ...l, params: { ...l.params, [key]: slot } } : l))
}

export function setOpacitySlot(p: Project, id: string, slot: number | { keyframes: { t: number; v: number }[] }): Project {
  return updateLayer(p, id, (l) => ({ ...l, opacity: slot }))
}

// --- masques, assets, timeline (média : media.ts) ----------------------------------

export function upsertMask(p: Project, mask: Mask): Project {
  return { ...p, masks: { ...p.masks, [mask.id]: mask } }
}

export function removeMask(p: Project, id: string): Project {
  const masks = { ...p.masks }
  delete masks[id]
  const layers = mapLayers(p.layers, (l) => (l.maskId === id ? { ...l, maskId: null } : l))
  return { ...p, masks, layers }
}

/** Les assets sont immuables : modifier = remplacer l'objet (le moteur met en cache par identité). */
export function upsertAsset(p: Project, asset: Asset): Project {
  return { ...p, assets: { ...p.assets, [asset.id]: asset } }
}

export function removeAsset(p: Project, id: string): Project {
  const assets = { ...p.assets }
  delete assets[id]
  return { ...p, assets }
}

export function setTimeline(p: Project, timeline: Partial<Project['timeline']>): Project {
  return { ...p, timeline: { ...p.timeline, ...timeline } }
}

export function setGroupCollapsed(p: Project, id: string, collapsed: boolean): Project {
  return updateLayer(p, id, (l) => (l.kind === 'group' ? { ...l, collapsed } : l))
}

/**
 * Ajoute un calque à côté de la sélection : dans le groupe sélectionné (en haut
 * de sa pile), sinon juste au-dessus du calque sélectionné, sinon en haut.
 */
export function addLayerNear(p: Project, layer: Layer, activeId: string | null): Project {
  const active = activeId ? findLayer(p.layers, activeId) : undefined
  if (active?.kind === 'group') return reparentLayer(insertLayer(p, layer), layer.id, active.id, active.children.length)
  return insertLayer(p, layer, activeId)
}

/**
 * Crée une région : un groupe masqué (rectangle central) qui recevra sa
 * propre pile d'effets. Placée comme addLayerNear.
 */
export function createRegion(p: Project, activeId: string | null): { project: Project; groupId: string } {
  const mask: Mask = {
    id: uid('mask'),
    name: 'Région',
    kind: 'vector',
    feather: 0,
    shapes: [{ type: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5 }],
  }
  // Région : ses effets s'appliquent à ce qui est en dessous, dans la zone (pas isolée).
  const group: GroupLayer = { ...createGroupLayer('Région'), maskId: mask.id, isolate: false }
  return { project: addLayerNear(upsertMask(p, mask), group, activeId), groupId: group.id }
}
