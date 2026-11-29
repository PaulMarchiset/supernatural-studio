import { describe, expect, it } from 'vitest'

import { analysisInputKey, analysisSource, layersBelow, needsRenderedInput } from './analysis'
import { setKeyframe } from './animation'
import { createCanvas, setPlacement } from './canvas'
import { createMediaLayer, mediaLayers } from './media'
import { createEffectLayer, createGroupLayer } from './ops'
import { PROJECT_FORMAT, parseProject, serializeProject } from './serialize'
import { emptyProject, type Layer, type MediaLayer, type Project } from './types'

const video = { width: 1920, height: 1080, fps: 30, duration: 2, frameCount: 60, hasAudio: false, codec: 'h264' }

function setup() {
  const clip = createMediaLayer({ kind: 'video', path: 'C:/v.mp4', info: video })
  const fluid = createEffectLayer('fluid', 'Fluidité', { intensity: 1, field: 'asset-1' })
  const blur = createEffectLayer('blur', 'Flou', { radius: 4 })
  const track = createEffectLayer('tracking', 'Suivi', { seed: 1 })
  const above = createEffectLayer('grain', 'Grain', { amount: 0.2 })
  const group = { ...createGroupLayer(), children: [blur, track, above] }
  const project: Project = {
    ...emptyProject(),
    layers: [clip, fluid, group],
    assets: { 'asset-1': { id: 'asset-1', kind: 'raster', width: 4, height: 4, channels: 2, format: 'f16', data: 'AAAA' } },
  }
  return { project, clip, fluid, blur, track, above, group }
}

const editLayer = (project: Project, id: string, f: (l: Layer) => Layer): Project => ({
  ...project,
  layers: project.layers.map((l) => (l.id === id ? f(l) : l.kind === 'group' ? { ...l, children: l.children.map((c) => (c.id === id ? f(c) : c)) } : l)),
})

describe('layersBelow', () => {
  it('calques d’avant, groupe parent réduit aux enfants d’avant', () => {
    const { project, clip, fluid, blur, track, group } = setup()
    const below = layersBelow(project.layers, track.id)!
    expect(below.map((l) => l.id)).toEqual([clip.id, fluid.id, group.id])
    expect((below[2] as Extract<Layer, { kind: 'group' }>).children.map((l) => l.id)).toEqual([blur.id])
    expect(layersBelow(project.layers, fluid.id)!.map((l) => l.id)).toEqual([clip.id])
    expect(layersBelow(project.layers, 'absent')).toBeNull()
  })
})

describe('needsRenderedInput', () => {
  it('vidéo seule : non ; calque visible dessous, photo, canevas, placement : oui', () => {
    const { project, fluid, blur, track, clip } = setup()
    expect(needsRenderedInput(project, track.id)).toBe(true)
    expect(needsRenderedInput(project, fluid.id)).toBe(false)
    const hidden: Project = {
      ...project,
      layers: project.layers.map((l) =>
        l.kind === 'group' ? { ...l, children: l.children.map((c) => (c.id === blur.id ? { ...c, visible: false } : c)) } : l.id === fluid.id ? { ...l, visible: false } : l,
      ),
    }
    expect(needsRenderedInput(hidden, track.id)).toBe(false)
    const asPhoto = editLayer(project, clip.id, (l) => ({ ...(l as MediaLayer), media: { kind: 'image', path: 'C:/p.jpg', raw: false, develop: {} as never } }))
    expect(needsRenderedInput(asPhoto, fluid.id)).toBe(true)
    expect(needsRenderedInput({ ...project, canvas: createCanvas({ width: 1080, height: 1350 }) }, fluid.id)).toBe(true)
    expect(needsRenderedInput(editLayer(project, clip.id, (l) => ({ ...l, opacity: 0.5 })), fluid.id)).toBe(true)
  })

  it('un deuxième média dessous : rendu ; au-dessus : sans effet', () => {
    const { project, fluid, clip } = setup()
    const extra = createMediaLayer({ kind: 'video', path: 'C:/w.mp4', info: video })
    expect(needsRenderedInput({ ...project, layers: [clip, extra, ...project.layers.slice(1)] }, fluid.id)).toBe(true)
    expect(needsRenderedInput({ ...project, layers: [...project.layers, extra] }, fluid.id)).toBe(false)
    // Rien sous le calque : pas de fichier à analyser.
    expect(analysisSource({ ...project, layers: [fluid, clip] }, fluid.id)).toBeNull()
    expect(analysisSource(project, fluid.id)).toBe('C:/v.mp4')
  })
})

describe('analysisInputKey', () => {
  it('change avec ce qui est en dessous, pas avec ce qui est au-dessus', () => {
    const { project, fluid, track, above } = setup()
    const key = analysisInputKey(project, track.id)
    expect(analysisInputKey(project, track.id)).toBe(key)
    // Animation de l'intensité de Fluidité : autre entrée.
    const animated = editLayer(project, fluid.id, (l) => (l.kind === 'effect' ? { ...l, params: { ...l.params, intensity: setKeyframe(l.params.intensity, 0, 0) } } : l))
    expect(analysisInputKey(animated, track.id)).not.toBe(key)
    // Réglages du calque analysé ou d'un calque au-dessus : même entrée.
    expect(analysisInputKey(editLayer(project, track.id, (l) => ({ ...l, name: 'x', opacity: 0.5 })), track.id)).toBe(key)
    expect(analysisInputKey(editLayer(project, above.id, (l) => ({ ...l, visible: false })), track.id)).toBe(key)
    // Contenu d'un asset utilisé dessous, durée de la timeline : autre entrée.
    const asset = { ...project, assets: { 'asset-1': { ...project.assets['asset-1'], data: 'AAAB' } } }
    expect(analysisInputKey(asset, track.id)).not.toBe(key)
    expect(analysisInputKey({ ...project, timeline: { duration: 3, fps: 30 } }, track.id)).not.toBe(key)
  })

  it('ne change pas après enregistrement et relecture du projet', () => {
    const { project, track } = setup()
    const extra = createMediaLayer({ kind: 'video', path: 'C:/w.mp4', info: video })
    const p = { ...project, layers: [extra, ...project.layers] }
    expect(analysisInputKey(parseProject(serializeProject(p)), track.id)).toBe(analysisInputKey(p, track.id))
  })

  it('les calques média dessous comptent : fichier, placement, ajout d’un média', () => {
    const { project, clip, track } = setup()
    const key = analysisInputKey(project, track.id)
    const canvas = { ...project, canvas: createCanvas({ width: 1080, height: 1080 }) }
    const ck = analysisInputKey(canvas, track.id)
    expect(analysisInputKey(setPlacement(canvas, clip.id, { x: 12 }, 0), track.id)).not.toBe(ck)
    expect(analysisInputKey(editLayer(project, clip.id, (l) => ({ ...(l as MediaLayer), media: { ...(l as MediaLayer).media, path: 'C:/w.mp4' } })), track.id)).not.toBe(key)
    const extra = createMediaLayer({ kind: 'image', path: 'C:/p.jpg', raw: false, develop: { exposure: 0, temperature: 0, tint: 0 } })
    const two = { ...project, layers: [clip, extra, ...project.layers.slice(1)] }
    expect(analysisInputKey(two, track.id)).not.toBe(key)
    const developed = editLayer(two, extra.id, (l) => ({ ...(l as MediaLayer), media: { ...(l as MediaLayer & { media: { kind: 'image' } }).media, develop: { exposure: 1, temperature: 0, tint: 0 } } }))
    expect(analysisInputKey(developed, track.id)).not.toBe(analysisInputKey(two, track.id))
  })
})

// --- Projets d'avant les calques média ------------------------------------------

/** FNV-1a 32 bits (copie de analysis.ts). */
function hash32(s: string, seed: number): number {
  let h = seed >>> 0
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h >>> 0
}

/** Clé telle que la calculait la v2 (une seule source, sans masque ni asset sous le calque). */
function v2Key(file: { source: { kind: string; path: string; start?: number; develop?: unknown }; canvas: unknown; timeline: unknown; below: unknown[] }) {
  const s = file.source
  const json = JSON.stringify({
    v: 1,
    source: s.kind === 'image' ? { path: s.path, develop: s.develop } : { path: s.path, start: s.start ?? 0 },
    canvas: file.canvas,
    timeline: file.timeline,
    below: file.below,
    masks: {},
    assets: {},
  })
  const hex = (n: number) => n.toString(16).padStart(8, '0')
  return `${hex(hash32(json, 0x811c9dc5))}${hex(hash32(json, 0x9e3779b9))}-${json.length.toString(36)}`
}

describe('migration des projets v1 / v2', () => {
  // Champs dans l'ordre de normalizeLayer : celui du projet relu, sur lequel la v2 calculait la clé.
  const blur = { id: 'layer-1', name: 'Flou', visible: true, opacity: 1, blend: 'normal', maskId: null, maskInvert: false, kind: 'effect', effectId: 'blur', params: { radius: 4 } }
  const track = { ...blur, id: 'layer-2', name: 'Suivi', effectId: 'tracking', params: { seed: 1 } }
  const canvas = { width: 1080, height: 1350, background: '#101010', preset: 'portrait', placement: { fit: 'fit', x: 10, y: 0, scale: 1.5, rotation: 0 } }
  const timeline = { duration: 2, fps: 30 }
  const file = (source: unknown, c: unknown) =>
    JSON.stringify({ format: PROJECT_FORMAT, version: 2, savedAt: '', project: { name: 'Ancien', source, canvas: c, layers: [blur, track], masks: {}, assets: {}, timeline } })

  it('la source devient le calque média du bas, le placement passe du canevas au calque', () => {
    const source = { kind: 'video', path: 'C:/v.mp4', info: video, start: 0.5 }
    const p = parseProject(file(source, canvas))
    expect(p.layers.map((l) => l.kind)).toEqual(['media', 'effect', 'effect'])
    const m = mediaLayers(p)[0]
    expect(m.media).toEqual(source)
    expect(m.name).toBe('v')
    expect(m.placement).toEqual(canvas.placement)
    expect(p.canvas).toEqual({ width: 1080, height: 1350, background: '#101010', preset: 'portrait', fit: 'fit' })
    // Sans source : aucun calque ajouté.
    expect(parseProject(file({ kind: 'none' }, null)).layers).toHaveLength(2)
  })

  it('les analyses enregistrées restent valides (même clé qu’avant)', () => {
    const vid = { kind: 'video', path: 'C:/v.mp4', info: video }
    expect(analysisInputKey(parseProject(file(vid, null)), 'layer-2')).toBe(v2Key({ source: vid, canvas: null, timeline, below: [blur] }))
    const img = { kind: 'image', path: 'C:/p.jpg', raw: true, develop: { exposure: 0.5, temperature: 0, tint: 0 } }
    expect(analysisInputKey(parseProject(file(img, canvas)), 'layer-2')).toBe(v2Key({ source: img, canvas, timeline, below: [blur] }))
    // Vidéo seule, sans canevas : toujours lue directement par ffmpeg.
    expect(needsRenderedInput(parseProject(file(vid, null)), 'layer-1')).toBe(false)
  })
})
