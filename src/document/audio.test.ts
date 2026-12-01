import { describe, expect, it } from 'vitest'

import { addAudioClip, audioClips, clipEnd, dbToGain, gainAt, removeAudioClip, setVideoSound, soundSources, updateAudioClip } from './audio'
import { addMediaLayer } from './media'
import { parseProject, serializeProject } from './serialize'
import { emptyProject, type MediaSource } from './types'

const video = (hasAudio: boolean): MediaSource => ({
  kind: 'video',
  path: 'C:\\v.mp4',
  info: { width: 1920, height: 1080, fps: 30, duration: 20, frames: 600, hasAudio } as never,
})

describe('son', () => {
  it('gain : volume en dB, fondus, muet', () => {
    expect(dbToGain(0)).toBe(1)
    expect(dbToGain(-6)).toBeCloseTo(0.501, 3)
    expect(dbToGain(-60)).toBe(0)
    const s = { volume: 0, fadeIn: 2, fadeOut: 1, muted: false }
    expect(gainAt(s, 10, 1)).toBeCloseTo(0.5, 9)
    expect(gainAt(s, 10, 5)).toBe(1)
    expect(gainAt(s, 10, 9.5)).toBeCloseTo(0.5, 9)
    expect(gainAt({ ...s, muted: true }, 10, 5)).toBe(0)
    expect(gainAt(s, 10, 11)).toBe(0)
  })

  it('pistes : ajout, découpe, suppression, relues depuis le fichier', () => {
    let p = emptyProject()
    const r = addAudioClip(p, 'C:\\musique\\titre.mp3', 30, 2)
    p = updateAudioClip(r.project, r.id, { in: 5, length: 10, volume: -3, fadeOut: 2 })
    const c = audioClips(p)[0]
    expect(c).toMatchObject({ name: 'titre.mp3', start: 2, in: 5, length: 10, volume: -3, fadeOut: 2 })
    expect(clipEnd(c)).toBe(12)
    const back = parseProject(serializeProject(p))
    expect(audioClips(back)).toEqual(audioClips(p))
    expect(audioClips(removeAudioClip(p, r.id))).toEqual([])
    // Ancien projet : pas de son ajouté.
    expect(parseProject(serializeProject(emptyProject())).audio).toBeUndefined()
  })

  it('sons à jouer : vidéo principale (si elle a du son) et pistes, coupés à la timeline', () => {
    let p = addMediaLayer(emptyProject(), video(true), null).project
    p = { ...p, timeline: { ...p.timeline, duration: 8 } }
    p = addAudioClip(p, 'C:\\a.mp3', 30, 6).project
    p = addAudioClip(p, 'C:\\b.mp3', 30, 9).project
    const s = soundSources(p)
    expect(s.map((x) => [x.path, x.at, x.length])).toEqual([
      ['C:\\v.mp4', 0, 8],
      ['C:\\a.mp3', 6, 2],
    ])
    expect(soundSources(setVideoSound(p, { muted: true })).map((x) => x.path)).toEqual(['C:\\a.mp3'])
    const silent = addMediaLayer(emptyProject(), video(false), null).project
    expect(soundSources(silent)).toEqual([])
  })
})
