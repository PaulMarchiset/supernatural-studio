import { describe, expect, it } from 'vitest'

import { analysisInputKey, needsRenderedInput } from './analysis'
import {
  addMediaLayer,
  findMediaLayer,
  firstMedia,
  mainVideo,
  mediaLayers,
  replaceMedia,
  setDevelop,
  setDuration,
  setVideoStart,
  videoStart,
} from './media'
import { createEffectLayer, createGroupLayer, duplicateLayer, moveLayer, removeLayer } from './ops'
import { PROJECT_FORMAT, parseProject, serializeProject } from './serialize'
import { emptyProject, type MediaSource, type Project } from './types'

const video = (duration: number, fps = 25, path = 'C:/v.mp4'): MediaSource => ({
  kind: 'video',
  path,
  info: { width: 1920, height: 1080, fps, duration, frameCount: Math.round(duration * fps), hasAudio: false, codec: 'h264' },
})
const photo = (path = 'C:/i.jpg'): MediaSource => ({ kind: 'image', path, raw: false, develop: { exposure: 0, temperature: 0, tint: 0 } })

const fixed = (duration: number): Project => ({ ...emptyProject(), timeline: { duration, fps: 30, fixed: true } })

/** Ajoute un média (au-dessus de `above`, sinon en haut) ; renvoie le projet et l'identifiant. */
function add(p: Project, m: MediaSource, above: string | null = null): [Project, string] {
  const r = addMediaLayer(p, m, above)
  return [r.project, r.layerId]
}

describe('calques média : ajout, remplacement, suppression', () => {
  it('ajoute au-dessus du calque actif, dans un groupe sélectionné, sinon en haut', () => {
    const fx = createEffectLayer('blur', 'Flou', {})
    const group = createGroupLayer()
    let p: Project = { ...emptyProject(), layers: [fx, group] }
    let a: string
    ;[p, a] = add(p, photo('C:/a.jpg'), fx.id)
    expect(p.layers.map((l) => l.id)).toEqual([fx.id, a, group.id])
    let b: string
    ;[p, b] = add(p, photo('C:/b.jpg'), group.id)
    expect(p.layers[2].kind === 'group' && p.layers[2].children.map((l) => l.id)).toEqual([b])
    let c: string
    ;[p, c] = add(p, photo('C:/c.jpg'))
    expect(p.layers[p.layers.length - 1].id).toBe(c)
    // Ordre de rendu, groupes compris ; le premier fixe la taille sans canevas.
    expect(mediaLayers(p).map((l) => l.id)).toEqual([a, b, c])
    expect(firstMedia(p)?.id).toBe(a)
    expect(findMediaLayer(p, a)?.name).toBe('a')
  })

  it('remplace le fichier : placement remis au centre, nom suivi sauf renommage', () => {
    let [p, id] = add(emptyProject(), photo('C:/a.jpg'))
    p = { ...p, layers: p.layers.map((l) => (l.kind === 'media' ? { ...l, placement: { ...l.placement, fit: 'fit', x: 40 } } : l)) }
    p = replaceMedia(p, id, photo('C:/b.jpg'))
    const l = findMediaLayer(p, id)!
    expect(l.media.path).toBe('C:/b.jpg')
    expect(l.name).toBe('b')
    expect(l.placement).toEqual({ fit: 'fit', x: 0, y: 0, scale: 1, rotation: 0 })
    p = { ...p, layers: p.layers.map((x) => ({ ...x, name: 'Fond' })) }
    expect(findMediaLayer(replaceMedia(p, id, photo('C:/c.jpg')), id)!.name).toBe('Fond')
    expect(replaceMedia(p, 'absent', photo())).toBe(p)
  })

  it('supprime, duplique et déplace comme les autres calques', () => {
    let [p, a] = add(emptyProject(), photo('C:/a.jpg'))
    let b: string
    ;[p, b] = add(p, video(10), a)
    p = moveLayer(p, b, -1)
    expect(mainVideo(p)?.id).toBe(b)
    expect(firstMedia(p)?.id).toBe(b)
    const dup = duplicateLayer(p, a)
    expect(mediaLayers(dup)).toHaveLength(3)
    expect(mediaLayers(removeLayer(p, b)).map((l) => l.id)).toEqual([a])
  })

  it('développement d’une photo seulement', () => {
    let [p, id] = add(emptyProject(), photo())
    p = setDevelop(p, id, { exposure: 1.5 })
    expect(findMediaLayer(p, id)!.media).toMatchObject({ develop: { exposure: 1.5, temperature: 0, tint: 0 } })
    const [v, vid] = add(emptyProject(), video(5))
    expect(setDevelop(v, vid, { exposure: 1 })).toEqual(v)
  })
})

describe('durée de la timeline', () => {
  it('sans durée fixe, la première vidéo impose sa durée et sa cadence', () => {
    const [p] = add(emptyProject(), video(42, 25))
    expect(p.timeline).toEqual({ duration: 42, fps: 25 })
  })

  it('une deuxième vidéo ne touche pas à la timeline', () => {
    const [p] = add(add(emptyProject(), video(42, 25))[0], video(8, 60, 'C:/w.mp4'))
    expect(p.timeline).toEqual({ duration: 42, fps: 25 })
  })

  it('durée fixe : une vidéo plus longue est coupée, sa cadence est gardée', () => {
    const [p] = add(fixed(15), video(42, 25))
    expect(p.timeline).toEqual({ duration: 15, fps: 25, fixed: true })
  })

  it('durée fixe : une vidéo plus courte garde sa propre fin', () => {
    expect(add(fixed(15), video(8))[0].timeline.duration).toBe(8)
  })

  it('une image ne touche pas à la timeline', () => {
    const [p] = add(fixed(15), photo())
    expect(p.timeline).toEqual({ duration: 15, fps: 30, fixed: true })
  })

  it('remplacer la vidéo principale : la timeline suit la nouvelle', () => {
    const [p, id] = add(emptyProject(), video(42, 25))
    expect(replaceMedia(p, id, video(12, 30, 'C:/w.mp4')).timeline).toEqual({ duration: 12, fps: 30 })
  })

  it('setDuration ne dépasse pas la fin de la vidéo principale', () => {
    const [p] = add(emptyProject(), video(10))
    expect(setDuration(p, 4).timeline.duration).toBe(4)
    expect(setDuration(p, 60).timeline.duration).toBe(10)
    expect(setDuration(p, 0).timeline.duration).toBe(0.1)
    expect(setDuration(emptyProject(), 60).timeline.duration).toBe(60)
  })

  it('début sans durée fixe : la fin reste en place, la durée suit (réversible)', () => {
    const [p, id] = add(emptyProject(), video(40))
    const start = (q: Project) => videoStart(findMediaLayer(q, id))
    const cut = setVideoStart(p, id, 12)
    expect(start(cut)).toBe(12)
    expect(cut.timeline.duration).toBe(28)
    const back = setVideoStart(cut, id, 2)
    expect(back.timeline.duration).toBe(38)
    // Jamais au-delà de la fin du passage.
    const late = setVideoStart(setDuration(p, 10), id, 30)
    expect(start(late)).toBeCloseTo(9.9)
    expect(late.timeline.duration).toBeCloseTo(0.1)
  })

  it('début avec durée fixe : le passage glisse sans changer de durée', () => {
    const [p, id] = add(fixed(15), video(40))
    const slid = setVideoStart(p, id, 12)
    expect(videoStart(findMediaLayer(slid, id))).toBe(12)
    expect(slid.timeline.duration).toBe(15)
    expect(videoStart(findMediaLayer(setVideoStart(p, id, 39), id))).toBe(25)
  })

  it('autre vidéo : son début glisse, la timeline ne bouge pas', () => {
    const [p0] = add(emptyProject(), video(40))
    const [p, b] = add(p0, video(10, 25, 'C:/w.mp4'))
    const slid = setVideoStart(p, b, 6)
    expect(videoStart(findMediaLayer(slid, b))).toBe(6)
    expect(slid.timeline).toEqual(p.timeline)
    expect(videoStart(findMediaLayer(setVideoStart(p, b, 50), b))).toBeCloseTo(9.9)
  })

  it('la durée ne dépasse pas ce qui reste après le début', () => {
    const [p, id] = add(emptyProject(), video(40))
    expect(setDuration(setVideoStart(p, id, 30), 60).timeline.duration).toBe(10)
  })

  it("une vidéo qui ne commence pas au début est rendue pour l'analyse", () => {
    const [p0, id] = add(emptyProject(), video(40))
    const layer = createEffectLayer('tracking', 'Suivi', {})
    const p = { ...p0, layers: [...p0.layers, layer] }
    expect(needsRenderedInput(p, layer.id)).toBe(false)
    const cut = setVideoStart(p, id, 5)
    expect(needsRenderedInput(cut, layer.id)).toBe(true)
    expect(analysisInputKey(cut, layer.id)).not.toBe(analysisInputKey(p, layer.id))
  })
})

describe('fichier projet', () => {
  it('relit les calques média, leur découpe et la progression des calques', () => {
    let [p, id] = add(emptyProject(), video(40))
    p = setVideoStart(p, id, 3)
    p = { ...p, layers: p.layers.map((l) => ({ ...l, fade: { kind: 'linear' as const, start: [0, 0] as [number, number], end: [1, 1] as [number, number], invert: false } })) }
    const back = parseProject(serializeProject(p))
    expect(back.layers).toEqual(p.layers)
    expect(back.timeline).toEqual(p.timeline)
  })

  it('ignore un calque média sans fichier', () => {
    const text = JSON.stringify({ format: PROJECT_FORMAT, version: 3, savedAt: '', project: { name: 'x', canvas: null, layers: [{ kind: 'media', id: 'm', name: 'm' }], masks: {}, assets: {}, timeline: { duration: 5, fps: 30 } } })
    expect(parseProject(text).layers).toEqual([])
  })
})
