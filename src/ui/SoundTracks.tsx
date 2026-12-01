// Pistes son sous la timeline : le son de la vidéo principale (s'il y en a)
// et les sons ajoutés. Chaque son est un bloc avec sa forme d'onde, calé sur
// la partie visible de la timeline (zoom) :
// - clic = le sélectionner (réglages dans le panneau de droite) ;
// - glisser = le déplacer dans le temps (calé sur les trames) ;
// - glisser un bord = le raccourcir / rallonger (début dans le fichier, longueur).
// Le son de la vidéo suit la vidéo : il ne se déplace pas.

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { audioClips, clipLength, updateAudioClip, videoSound, type AudioClip } from '../document/audio'
import { mainVideo, videoStart } from '../document/media'
import { frameWindow } from '../lib/timeview'
import { Icon } from './icons'
import { useProject, useServices, useSession } from './services'

/** Forme d'onde de `path` entre `from` et `to` (s du fichier) dans un canvas de la taille du bloc. */
function Wave({ path, from, to, fadeIn, fadeOut, length }: { path: string; from: number; to: number; fadeIn: number; fadeOut: number; length: number }) {
  const { actions } = useServices()
  const ref = useRef<HTMLCanvasElement>(null)
  const [data, setData] = useState<{ peaks: Float32Array; duration: number } | null>(null)
  const [size, setSize] = useState<[number, number]>([0, 0])

  useEffect(() => {
    let live = true
    actions
      .soundPeaks(path)
      .then((d) => live && setData(d))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [actions, path])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(() => setSize([el.clientWidth, el.clientHeight]))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || !data || !size[0]) return
    const dpr = window.devicePixelRatio || 1
    const w = Math.round(size[0] * dpr)
    const h = Math.round(size[1] * dpr)
    el.width = w
    el.height = h
    const g = el.getContext('2d')
    if (!g) return
    g.clearRect(0, 0, w, h)
    const { peaks, duration } = data
    g.fillStyle = getComputedStyle(el).color
    for (let x = 0; x < w; x++) {
      const t = from + ((to - from) * x) / w
      const i = Math.min(peaks.length - 1, Math.max(0, Math.floor((t / Math.max(duration, 1e-6)) * peaks.length)))
      // Fondus : la forme d'onde s'amincit.
      const local = t - from
      let k = 1
      if (fadeIn > 0 && local < fadeIn) k *= local / fadeIn
      if (fadeOut > 0 && local > length - fadeOut) k *= Math.max(0, (length - local) / fadeOut)
      const a = peaks[i] * k * (h / 2 - 1)
      g.fillRect(x, h / 2 - a, 1, Math.max(1, 2 * a))
    }
  }, [data, size, from, to, fadeIn, fadeOut, length])

  return <canvas ref={ref} className="sound-wave" />
}

export function SoundTracks() {
  const { store, session, playback } = useServices()
  const project = useProject((p) => p)
  const selected = useSession((s) => s.selectedSound)
  const timeView = useSession((s) => s.timeView)
  const { duration, fps } = project.timeline
  const [f0, f1] = frameWindow(timeView, duration, fps)
  const t0 = f0 / fps
  const span = (f1 - f0) / fps
  const main = mainVideo(project)
  const clips = audioClips(project)
  const hasVideoSound = !!main?.media.info.hasAudio
  if (!hasVideoSound && !clips.length) return null

  const box = (at: number, len: number) => {
    const a = (at - t0) / span
    const b = (at + len - t0) / span
    if (b < 0 || a > 1) return null
    return { left: `${Math.max(0, a) * 100}%`, width: `${(Math.min(1, b) - Math.max(0, a)) * 100}%`, cutL: a < 0 ? -a * span : 0, cutR: b > 1 ? (b - 1) * span : 0 }
  }
  const select = (id: string) => session.update({ selectedSound: id, activeLayerId: null })

  /** Glisser un bloc (mode 'move') ou un de ses bords ('in' / 'out'). */
  const drag = (e: React.PointerEvent, clip: AudioClip, mode: 'move' | 'in' | 'out') => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    select(clip.id)
    const track = (e.currentTarget as HTMLElement).closest('.sound-track')!.getBoundingClientRect()
    const x0 = e.clientX
    const base = clip
    const len0 = clipLength(base)
    let moved = false
    const snap = (t: number) => Math.round(t * fps) / fps
    const move = (ev: PointerEvent) => {
      if (!moved && Math.abs(ev.clientX - x0) < 3) return
      if (!moved) {
        moved = true
        store.begin(mode === 'move' ? 'Déplacer le son' : 'Couper le son')
      }
      const d = ((ev.clientX - x0) / Math.max(1, track.width)) * span
      let patch: Partial<AudioClip>
      if (mode === 'move') patch = { start: Math.max(0, snap(base.start + d)) }
      else if (mode === 'in') {
        // Bord gauche : le début dans le fichier et l'instant avancent ensemble, la fin reste.
        const dd = Math.max(-base.in, Math.min(len0 - 1 / fps, snap(d)))
        patch = { in: base.in + dd, start: base.start + dd, length: len0 - dd }
      } else patch = { length: Math.max(1 / fps, Math.min(base.duration - base.in, snap(len0 + d))) }
      store.apply('Son', (p) => updateAudioClip(p, base.id, patch))
    }
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      if (moved) store.commit()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  const vs = videoSound(project)
  const mainBox = hasVideoSound ? box(0, duration) : null

  return (
    <div className="sound-rows">
      {hasVideoSound ? (
        <div className="key-row">
          <button className={`key-label layer-pick sound-label${selected === 'video' ? ' on' : ''}`} onClick={() => select('video')} title="Son de la vidéo">
            <Icon name="film" size={12} />
            {vs.muted ? <s>Vidéo</s> : 'Vidéo'}
          </button>
          <div className="sound-track">
            {mainBox ? (
              <div
                className={`sound-clip fixed${selected === 'video' ? ' sel' : ''}${vs.muted ? ' muted' : ''}`}
                style={{ left: mainBox.left, width: mainBox.width }}
                onPointerDown={() => select('video')}
                onDoubleClick={() => playback.seek(0)}
              >
                <Wave
                  path={main!.media.path}
                  from={videoStart(main!) + mainBox.cutL}
                  to={videoStart(main!) + duration - mainBox.cutR}
                  fadeIn={vs.fadeIn - mainBox.cutL}
                  fadeOut={vs.fadeOut}
                  length={duration - mainBox.cutL - mainBox.cutR}
                />
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      {clips.map((c) => {
        const len = clipLength(c)
        const b = box(c.start, len)
        return (
          <div key={c.id} className="key-row">
            <button className={`key-label layer-pick sound-label${selected === c.id ? ' on' : ''}`} onClick={() => select(c.id)} title={c.path}>
              <Icon name="music" size={12} />
              {c.muted ? <s>{c.name}</s> : c.name}
            </button>
            <div className="sound-track">
              {b ? (
                <div
                  className={`sound-clip${selected === c.id ? ' sel' : ''}${c.muted ? ' muted' : ''}`}
                  style={{ left: b.left, width: b.width }}
                  onPointerDown={(e) => drag(e, c, 'move')}
                  title={c.name}
                >
                  <Wave path={c.path} from={c.in + b.cutL} to={c.in + len - b.cutR} fadeIn={c.fadeIn - b.cutL} fadeOut={c.fadeOut} length={len - b.cutL - b.cutR} />
                  {b.cutL === 0 ? <span className="sound-edge in" onPointerDown={(e) => drag(e, c, 'in')} /> : null}
                  {b.cutR === 0 ? <span className="sound-edge out" onPointerDown={(e) => drag(e, c, 'out')} /> : null}
                </div>
              ) : null}
            </div>
          </div>
        )
      })}
    </div>
  )
}
