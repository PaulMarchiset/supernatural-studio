// Timeline : transport, barre de temps (images-clés du calque actif), durée /
// cadence, et ligne d'état à droite. Le bouton ◆ déplie une piste par
// paramètre animé ; chaque losange se glisse dans le temps (KeyMark).
// Maj / Ctrl + clic : plusieurs images-clés ; F9 : courbe Douce sur la
// sélection (ou sur l'image-clé sous la tête de lecture) ; Échap : désélectionner.

import { useEffect, useState } from 'react'

import { keyframeTimes } from '../document/animation'
import { EASE_PRESETS } from '../document/ease'
import { animatedTracks, formatTrackValue, layerKeyEase, setKeysEase, type KeyRef } from '../document/keyframes'
import { hasVideo, mainVideo, setDuration, videoStart } from '../document/media'
import { findLayer, setTimeline } from '../document/ops'
import { formatTime } from '../lib/util'
import { StatusLine } from './Chrome'
import { isTextEntry } from './events'
import { Icon } from './icons'
import { KeyMark } from './KeyMark'
import { Dropdown } from './params/Dropdown'
import { useProject, useServices, useSession } from './services'

/** Courbe posée par F9 (préréglage Douce, comme « Easy Ease » d'After Effects). */
const DEFAULT_EASE = EASE_PRESETS.find((p) => p.id === 'smooth')!.ease

const PLACEMENT_LABELS: Record<string, string> = { x: 'X', y: 'Y', scale: 'Échelle', rotation: 'Rotation' }

export function Timeline() {
  const { store, session, playback, effects } = useServices()
  const [open, setOpen] = useState(false)
  const timeline = useProject((p) => p.timeline)
  const video = useProject(hasVideo)
  // Ce qui reste de la vidéo principale après son début (calque média → Découpe).
  const sourceDuration = useProject((p) => {
    const main = mainVideo(p)
    return main ? main.media.info.duration - videoStart(main) : undefined
  })
  const time = useSession((s) => s.time)
  const playing = useSession((s) => s.playing)
  const loop = useSession((s) => s.loop)
  const activeId = useSession((s) => s.activeLayerId)
  const layer = useProject((p) => (activeId ? findLayer(p.layers, activeId) : undefined))
  const { duration, fps } = timeline
  const frames = Math.max(1, Math.round(duration * fps))
  const frame = Math.min(frames - 1, Math.round(time * fps))
  const progress = frames > 1 ? frame / (frames - 1) : 0

  const tracks = layer ? animatedTracks(layer) : []
  const keys = [...new Set(tracks.flatMap((tr) => keyframeTimes(tr.slot)))].sort((a, b) => a - b)
  const def = layer?.kind === 'effect' ? effects.get(layer.effectId) : undefined
  const label = (id: string): string => {
    if (id === 'opacity') return 'Opacité'
    if (id === 'fade:start') return 'Progression · début'
    if (id === 'fade:end') return 'Progression · fin'
    if (id.startsWith('placement:')) return PLACEMENT_LABELS[id.slice('placement:'.length)] ?? id
    const k = id.slice('param:'.length)
    return def?.params[k]?.label ?? k
  }
  const onKey = (t: number) => Math.abs(t - frame / fps) < 0.5 / fps

  // F9 : courbe par défaut ; Échap : vider la sélection d'images-clés.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || isTextEntry()) return
      const s = session.get()
      const id = s.activeLayerId
      if (e.key === 'Escape' && s.keySelection) {
        session.update({ keySelection: null })
        return
      }
      if (e.key !== 'F9' || !id) return
      const l = findLayer(store.get().layers, id)
      if (!l) return
      let keys: KeyRef[] = s.keySelection?.layerId === id ? s.keySelection.keys : []
      if (!keys.length) {
        // Sans sélection : l'image-clé sous la tête de lecture (toutes ses pistes).
        const now = Math.round(s.time * store.get().timeline.fps) / store.get().timeline.fps
        const at = animatedTracks(l).flatMap((tr) => keyframeTimes(tr.slot)).find((t) => Math.abs(t - now) < 1e-4)
        if (at === undefined) return
        keys = [{ t: at, ids: null }]
      }
      e.preventDefault()
      store.apply("Courbe de l'image-clé", (p) => setKeysEase(p, id, keys, DEFAULT_EASE))
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [store, session])
  const keyTitle = (t: number) =>
    tracks
      .filter((tr) => keyframeTimes(tr.slot).some((k) => Math.abs(k - t) < 1e-4))
      .map((tr) => `${label(tr.id)} : ${formatTrackValue(tr.slot, t)}`)
      .concat(formatTime(t, fps))
      .join('\n')

  return (
    <footer className="timeline">
      {open && layer
        ? tracks.map((tr) => (
            <div key={tr.id} className="key-row">
              <span className="key-label">{label(tr.id)}</span>
              <div className="key-track">
                {keyframeTimes(tr.slot).map((t) => (
                  <KeyMark
                    key={t}
                    t={t}
                    layerId={layer.id}
                    ids={[tr.id]}
                    active={onKey(t)}
                    ease={layerKeyEase(layer, t, [tr.id])}
                    title={`${label(tr.id)} : ${formatTrackValue(tr.slot, t)} · ${formatTime(t, fps)}`}
                  />
                ))}
              </div>
            </div>
          ))
        : null}
      <div className="transport">
        <button className="icon-btn" title="Début  Origine" onClick={() => playback.seek(0)}>
          <Icon name="skip-back" size={16} />
        </button>
        <button className="icon-btn" title="Trame précédente  ←" onClick={() => playback.step(-1)}>
          <Icon name="chevron-left" size={16} />
        </button>
        <button className="icon-btn play" title="Lecture / pause  Espace" onClick={() => playback.toggle()}>
          <Icon name={playing ? 'pause' : 'play'} size={16} />
        </button>
        <button className="icon-btn" title="Trame suivante  →" onClick={() => playback.step(1)}>
          <Icon name="chevron-right" size={16} />
        </button>
        <button className={`icon-btn${loop ? ' on' : ''}`} title="Boucle" onClick={() => session.update({ loop: !loop })}>
          <Icon name="repeat" size={16} />
        </button>
        <button
          className={`icon-btn${open && tracks.length ? ' on' : ''}`}
          title="Images-clés par paramètre"
          disabled={!tracks.length}
          onClick={() => setOpen(!open)}
        >
          <Icon name="diamond" size={16} />
        </button>
      </div>
      <div className="tc">
        <span>{formatTime(time, fps)}</span>
        <span className="tc-dim">/ {formatTime(duration, fps)}</span>
      </div>
      <div className="scrub-track">
        <div className="track-fill" style={{ width: `${progress * 100}%` }} />
        {layer ? keys.map((t) => <KeyMark key={t} t={t} layerId={layer.id} ids={null} active={onKey(t)} ease={layerKeyEase(layer, t)} title={keyTitle(t)} />) : null}
        <input type="range" min={0} max={frames - 1} step={1} value={frame} onChange={(e) => playback.seek(Number(e.target.value) / fps)} />
      </div>
      <div className="timing">
        {/* Vidéo : la durée coupe la vidéo (au plus sa longueur), la cadence est la sienne. */}
        <input
          className="num"
          type="number"
          min={0.1}
          max={sourceDuration}
          step={0.5}
          value={Math.round(duration * 100) / 100}
          title="Durée (s)"
          onChange={(e) => store.apply('Durée', (p) => setDuration(p, Number(e.target.value)))}
        />
        <span>s</span>
        {video ? (
          <span>{fps.toFixed(2)} i/s</span>
        ) : (
          <>
            <Dropdown
              className="small"
              title="Cadence"
              value={String(fps)}
              options={[24, 25, 30, 50, 60].map((f) => ({ value: String(f), label: `${f} i/s` }))}
              onChange={(v) => store.apply('Cadence', (p) => setTimeline(p, { fps: Number(v) }))}
            />
          </>
        )}
      </div>
      <StatusLine />
    </footer>
  )
}
