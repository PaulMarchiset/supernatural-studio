// Lecture : photos seules → le temps avance en temps réel ; avec une vidéo →
// trames décodées séquentiellement, cadencées sur la vidéo principale (les
// autres vidéos suivent, cf. MediaManager.playAt).

import { hasMedia } from '../document/media'
import type { DocumentStore } from '../document/store'
import type { SessionStore } from '../document/session'
import type { AudioPlayer } from '../media/audio'
import type { MediaManager } from '../media/manager'
import type { Playback } from '../ui/services'

export function createPlayback(store: DocumentStore, session: SessionStore, media: MediaManager, audio: AudioPlayer): Playback {
  let token = 0

  const snap = (t: number) => {
    const { fps, duration } = store.get().timeline
    const frames = Math.max(1, Math.round(duration * fps))
    return Math.max(0, Math.min(frames - 1, Math.round(t * fps))) / fps
  }

  const pause = () => {
    token++
    audio.stop()
    session.update((s) => ({ playing: false, time: snap(s.time) }))
  }

  const playStill = (my: number) => {
    const { duration } = store.get().timeline
    let last = performance.now()
    const tick = (now: number) => {
      if (my !== token) return
      let t = session.get().time + (now - last) / 1000
      last = now
      if (t >= duration) {
        if (!session.get().loop) return pause()
        t = t % duration
        audio.start(store.get(), t)
      }
      session.update({ time: t })
      requestAnimationFrame(tick)
    }
    requestAnimationFrame(tick)
  }

  // Vidéo : la trame affichée suit l'horloge. Si le rendu prend du retard, les
  // trames intermédiaires sont sautées : une seconde dure toujours une seconde.
  const playVideo = async (my: number) => {
    const { fps } = store.get().timeline
    let start = Math.round(session.get().time * fps)
    let t0 = performance.now()
    while (my === token) {
      const target = start + Math.floor(((performance.now() - t0) * fps) / 1000)
      // Vidéo coupée par la durée du projet : la fin de la timeline vaut fin de fichier.
      const frames = Math.max(1, Math.round(store.get().timeline.duration * fps))
      let index = target < frames ? await media.playAt(target) : null
      if (my !== token) return
      if (index !== null && index >= frames) index = null
      if (index === null) {
        if (!session.get().loop || !(await media.showFrame(0))) return pause()
        index = 0
        start = 0
        t0 = performance.now()
        audio.start(store.get(), 0)
      }
      session.update({ time: index / fps })
      // N'affiche pas plus vite que la source : attend l'heure de la trame suivante.
      const wait = t0 + ((index + 1 - start) * 1000) / fps - performance.now()
      if (wait > 1) await new Promise((r) => setTimeout(r, wait))
    }
  }

  const play = () => {
    if (!hasMedia(store.get())) return
    const my = ++token
    const { duration } = store.get().timeline
    if (session.get().time >= duration - 1e-3) session.update({ time: 0 })
    session.update({ playing: true })
    audio.start(store.get(), session.get().time)
    if (media.isVideo) void playVideo(my)
    else playStill(my)
  }

  return {
    play,
    pause,
    toggle: () => (session.get().playing ? pause() : play()),
    step(frames) {
      if (session.get().playing) pause()
      const { fps } = store.get().timeline
      session.update((s) => ({ time: snap(s.time + frames / fps) }))
    },
    seek(time) {
      if (session.get().playing) pause()
      session.update({ time: snap(time) })
    },
  }
}
