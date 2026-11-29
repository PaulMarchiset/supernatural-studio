// Cible d'une sélection et écriture du masque, en opérations pures sur le projet.
//
// Une « région » = un groupe masqué contenant le calque actif : ses enfants
// forment la pile d'effets de la région, composée avec le mode / l'opacité /
// le masque du groupe.
//
// - le calque actif a un masque → on l'édite ;
// - sinon → on crée un masque et on l'assigne au calque actif ;
// - « nouvelle région » (option, ou Ctrl au début du geste) → le calque actif
//   est placé dans un nouveau groupe masqué (si le calque actif est déjà un
//   groupe masqué, l'option l'édite au lieu d'en imbriquer un autre ; Ctrl force) ;
// - aucun calque actif → groupe « Région » vide en haut de la pile.
//
// Un groupe créé par « + Effet › Région » (op createRegion) est un groupe
// masqué : les outils éditent donc directement son masque.

import { createGroupLayer, findLayer, groupLayer, insertLayer, removeAsset, removeMask, setLayerProps, upsertAsset, upsertMask } from '../../document/ops'
import type { Layer, Mask, MaskShape, Project } from '../../document/types'
import { uid } from '../../lib/util'
import { combineMasks, decodeMask, encodeMask, filledMask, maskSizeFor, primeDecoded, rasterizeShapes, type MaskBuffer, type SelectMode } from './raster'

export interface Target {
  /** Projet avec la structure prête (groupe créé le cas échéant). */
  project: Project
  /** Calque (ou groupe) qui porte le masque. */
  layerId: string
  maskId: string
  /** Masque existant (null : à créer). */
  mask: Mask | null
  /** Un groupe-région vient d'être créé (à rendre actif). */
  region: boolean
}

export const MODE_OPTIONS = [
  { value: 'replace', label: 'Remplacer' },
  { value: 'add', label: 'Ajouter' },
  { value: 'subtract', label: 'Soustraire' },
]

export function wantsNewRegion(active: Layer | null, option: boolean, force: boolean): boolean {
  if (!active || force) return true
  return option && !(active.kind === 'group' && active.maskId)
}

export function resolveTarget(p: Project, activeId: string | null, newRegion: boolean): Target {
  const active = activeId ? (findLayer(p.layers, activeId) ?? null) : null
  if (!active || newRegion) {
    const maskId = uid('mask')
    if (active) {
      const { project, groupId } = groupLayer(p, active.id)
      return { project: setLayerProps(project, groupId, { name: 'Région' }), layerId: groupId, maskId, mask: null, region: true }
    }
    const g = createGroupLayer('Région')
    return { project: insertLayer(p, g), layerId: g.id, maskId, mask: null, region: true }
  }
  const existing = active.maskId ? p.masks[active.maskId] : undefined
  if (existing) return { project: p, layerId: active.id, maskId: existing.id, mask: existing, region: false }
  return { project: p, layerId: active.id, maskId: uid('mask'), mask: null, region: false }
}

/** Écrit le masque et l'assigne au calque cible. */
export function writeMask(p: Project, layerId: string, mask: Mask): Project {
  return setLayerProps(upsertMask(p, mask), layerId, { maskId: mask.id })
}

/** Supprime un asset que plus aucun masque ne référence. */
export function dropOrphanAsset(p: Project, assetId: string): Project {
  const used = Object.values(p.masks).some((m) => m.kind === 'raster' && m.assetId === assetId)
  return used || !p.assets[assetId] ? p : removeAsset(p, assetId)
}

/** Retire le masque (désélection) et son asset orphelin. */
export function clearMask(p: Project, maskId: string): Project {
  const m = p.masks[maskId]
  if (!m) return p
  const q = removeMask(p, maskId)
  return m.kind === 'raster' ? dropOrphanAsset(q, m.assetId) : q
}

/** Taille raster d'un masque : celle de son asset, sinon dérivée de l'image. */
export function rasterSizeFor(p: Project, mask: Mask | null, imageW: number, imageH: number): [number, number] {
  if (mask?.kind === 'raster') {
    const a = p.assets[mask.assetId]
    if (a) return [a.width, a.height]
  }
  return maskSizeFor(imageW, imageH)
}

/**
 * Tampon de départ d'un masque (pinceau, soustraction) : masque raster décodé,
 * masque vectoriel rastérisé, ou rempli de `empty` s'il n'y a pas de masque
 * (0 = rien, 255 = tout : un calque sans masque s'applique partout).
 */
export function maskToBuffer(p: Project, mask: Mask | null, w: number, h: number, imageW: number, empty: number): MaskBuffer {
  if (mask?.kind === 'raster') {
    const a = p.assets[mask.assetId]
    const buf = a ? decodeMask(a) : null
    if (buf) return buf
  }
  if (mask?.kind === 'vector') return rasterizeShapes(mask.shapes, w, h, (mask.feather * w) / Math.max(1, imageW))
  return filledMask(w, h, empty)
}

/** Écrit un tampon comme masque raster de la cible (nouvel asset, immuable). */
export function writeRaster(p: Project, t: Pick<Target, 'layerId' | 'maskId' | 'mask'>, buf: MaskBuffer, name = 'Masque'): Project {
  const assetId = t.mask?.kind === 'raster' ? t.mask.assetId : `${t.maskId}_px`
  const asset = encodeMask(assetId, buf)
  primeDecoded(asset, buf)
  return writeMask(upsertAsset(p, asset), t.layerId, { id: t.maskId, name: t.mask?.name ?? name, kind: 'raster', assetId })
}

/**
 * Applique une forme (uv) à la cible selon le mode. Reste vectoriel quand c'est
 * possible (remplacer ; ajouter à un masque vectoriel), sinon passe en raster.
 */
export function applyShape(t: Target, shape: MaskShape, mode: SelectMode, feather: number, imageW: number, imageH: number): Project {
  const m = t.mask
  if (mode === 'replace' || (mode === 'add' && m?.kind !== 'raster')) {
    const shapes = mode === 'add' && m?.kind === 'vector' ? [...m.shapes, shape] : [shape]
    const p = writeMask(t.project, t.layerId, { id: t.maskId, name: m?.name ?? 'Sélection', kind: 'vector', shapes, feather })
    return m?.kind === 'raster' ? dropOrphanAsset(p, m.assetId) : p
  }
  const [w, h] = rasterSizeFor(t.project, m, imageW, imageH)
  if (!w || !h) return t.project
  const base = maskToBuffer(t.project, m, w, h, imageW, mode === 'subtract' ? 255 : 0)
  const shapeBuf = rasterizeShapes([shape], w, h, (feather * w) / Math.max(1, imageW))
  return writeRaster(t.project, t, combineMasks(base, shapeBuf, mode), 'Sélection')
}
