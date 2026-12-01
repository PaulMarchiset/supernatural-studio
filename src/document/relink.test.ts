import { describe, expect, it } from 'vitest'

import { addMediaLayer, mediaLayers } from './media'
import { packageLayout, relinkMedia, resolveMedia, siblingsIn, withRelativePaths, type FileAccess } from './relink'
import { parseProject, serializeProject } from './serialize'
import { emptyProject, type MediaSource, type Project } from './types'

const image = (path: string): MediaSource => ({ kind: 'image', path, raw: false, develop: { exposure: 0, temperature: 0, tint: 0 } })

function project(...paths: string[]): Project {
  let p = emptyProject()
  for (const path of paths) p = addMediaLayer(p, image(path), null).project
  return p
}

/** Disque simulé : les fichiers présents. */
function disk(...present: string[]): FileAccess {
  const has = new Set(present.map((x) => x.toLowerCase()))
  return {
    exist: async (paths) => paths.map((x) => has.has(x.toLowerCase())),
    find: async (roots, names) =>
      names.map((n) => present.find((f) => roots.some((r) => f.toLowerCase().startsWith(r.toLowerCase())) && f.toLowerCase().endsWith(`\\${n.toLowerCase()}`)) ?? null),
  }
}

const paths = (p: Project) => mediaLayers(p).map((l) => l.media.path)

describe('médias déplacés', () => {
  it('le chemin relatif au .pmx est enregistré et relu', () => {
    const p = withRelativePaths(project('C:\\Projets\\Affiche\\media\\a.jpg'), 'C:\\Projets\\Affiche\\affiche.pmx')
    const back = parseProject(serializeProject(p))
    expect(mediaLayers(back)[0].media.rel).toBe('media/a.jpg')
  })

  it('rien de déplacé : rien ne change', async () => {
    const p = project('C:\\P\\a.jpg')
    const r = await resolveMedia(p, 'C:\\P\\x.pmx', disk('C:\\P\\a.jpg'))
    expect(r).toEqual({ project: p, relinked: false, missing: [] })
  })

  it('dossier projet + médias déplacé d’un bloc : retrouvé par le chemin relatif', async () => {
    const p = withRelativePaths(project('C:\\Old\\Affiche\\media\\a.jpg'), 'C:\\Old\\Affiche\\x.pmx')
    const r = await resolveMedia(p, 'D:\\New\\Affiche\\x.pmx', disk('D:\\New\\Affiche\\media\\a.jpg'))
    expect(paths(r.project)).toEqual(['D:\\New\\Affiche\\media\\a.jpg'])
    expect(r.relinked).toBe(true)
    expect(r.missing).toEqual([])
  })

  it('même nom sous le dossier du projet, sinon introuvable', async () => {
    const p = project('C:\\Photos\\a.jpg', 'C:\\Photos\\b.jpg')
    const r = await resolveMedia(p, 'C:\\Projet\\x.pmx', disk('C:\\Projet\\rushs\\a.jpg'))
    expect(paths(r.project)).toEqual(['C:\\Projet\\rushs\\a.jpg', 'C:\\Photos\\b.jpg'])
    expect(r.missing.map((m) => m.name)).toEqual(['b.jpg'])
  })

  it('un média retrouvé à la main relie ceux du même dossier', async () => {
    const missing = [
      { layerId: 'x', name: 'b.jpg', path: 'C:\\Old\\b.jpg' },
      { layerId: 'y', name: 'c.jpg', path: 'C:\\Old\\c.jpg' },
    ]
    expect(await siblingsIn('E:\\Disque', missing, disk('E:\\Disque\\c.jpg'))).toEqual([{ layerId: 'y', path: 'E:\\Disque\\c.jpg' }])
  })

  it('relier garde les réglages et efface l’ancien chemin relatif', () => {
    const p = withRelativePaths(project('C:\\P\\a.jpg'), 'C:\\P\\x.pmx')
    const id = mediaLayers(p)[0].id
    const m = mediaLayers(relinkMedia(p, id, 'D:\\a.jpg'))[0].media
    expect(m).toEqual({ ...image('D:\\a.jpg') })
  })
})

describe('paquet .pmp', () => {
  it('médias sous media/, noms uniques, chemins relatifs résolus à l’ouverture', async () => {
    const p = project('C:\\A\\photo.jpg', 'C:\\B\\photo.jpg', 'C:\\A\\photo.jpg')
    const { project: packed, files } = packageLayout(p)
    expect(files).toEqual([
      { src: 'C:\\A\\photo.jpg', name: 'media/photo.jpg' },
      { src: 'C:\\B\\photo.jpg', name: 'media/photo (2).jpg' },
    ])
    expect(paths(packed)).toEqual(['media/photo.jpg', 'media/photo (2).jpg', 'media/photo.jpg'])
    // Décompressé dans D:\Recu\Affiche : chemins absolus, sans compter comme un déplacement.
    const r = await resolveMedia(packed, 'D:\\Recu\\Affiche\\project.pmx', disk('D:\\Recu\\Affiche\\media\\photo.jpg', 'D:\\Recu\\Affiche\\media\\photo (2).jpg'))
    expect(paths(r.project)).toEqual(['D:\\Recu\\Affiche\\media\\photo.jpg', 'D:\\Recu\\Affiche\\media\\photo (2).jpg', 'D:\\Recu\\Affiche\\media\\photo.jpg'])
    expect(r.relinked).toBe(false)
    expect(r.missing).toEqual([])
  })
})

describe('pistes son', () => {
  it('dans le paquet et retrouvées comme les médias', async () => {
    const { addAudioClip } = await import('./audio')
    let p = project('C:\\A\\photo.jpg')
    p = addAudioClip(p, 'C:\\Sons\\musique.mp3', 30, 0).project
    const { project: packed, files } = packageLayout(p)
    expect(files.map((x) => x.name)).toEqual(['media/photo.jpg', 'media/musique.mp3'])
    expect(packed.audio?.[0].path).toBe('media/musique.mp3')
    const moved = await resolveMedia(p, 'C:\\Projet\\x.pmx', disk('C:\\A\\photo.jpg', 'C:\\Projet\\sons\\musique.mp3'))
    expect(moved.project.audio?.[0].path).toBe('C:\\Projet\\sons\\musique.mp3')
    expect(moved.relinked).toBe(true)
  })
})
