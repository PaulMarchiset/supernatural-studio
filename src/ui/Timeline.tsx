// Timeline : transport, barre de temps (images-clés du calque actif), durée /
// cadence, et ligne d'état à droite. Le bouton ◆ déplie une piste par
// paramètre animé ; chaque losange se glisse dans le temps (KeyMark).
// Maj / Ctrl + clic : plusieurs images-clés ; F9 : courbe Douce sur la
// sélection (ou sur l'image-clé sous la tête de lecture) ; Échap : désélectionner.
// Zoom : molette sur la barre de temps (autour du pointeur), Maj + molette pour
// défiler, + / − autour de la tête de lecture ; le bandeau sous la barre montre
// la partie visible (glisser pour défiler, double-clic pour tout revoir).
// Pistes dépliées : hauteur réglable (bord du haut), glisser dans le vide =
// sélection au lasso. Sans calque sélectionné : une piste par calque animé,
// et sur la barre de temps les images-clés de tous les calques.

import { useEffect, useMemo, useRef, useState } from 'react'

import { keyframeTimes } from '../document/animation'
import { EASE_PRESETS } from '../document/ease'
import { animatedTracks, formatTrackValue, layerKeyEase, sameKey, setKeysEase, type KeyRef } from '../document/keyframes'
import { hasVideo, mainVideo, setDuration, videoStart } from '../document/media'
import { findLayer, flattenLayers, setTimeline } from '../document/ops'
import { frameWindow, panView, revealTime, zoomView, type TimeView } from '../lib/timeview'
import { formatTime } from '../lib/util'
import { StatusLine } from './Chrome'
import { SoundTracks } from './SoundTracks'
import { isTextEntry } from './events'
import { Icon } from './icons'
import { KeyMark } from './KeyMark'
import { Dropdown } from './params/Dropdown'
import { usePersistedNumber, usePersistedText } from './persist'
import { useProject, useServices, useSession } from './services'

/** Courbe posée par F9 (préréglage Douce, comme « Easy Ease » d'After Effects). */
const DEFAULT_EASE = EASE_PRESETS.find((p) => p.id === 'smooth')!.ease

const PLACEMENT_LABELS: Record<string, string> = { x: 'X', y: 'Y', scale: 'Échelle', rotation: 'Rotation' }

export function Timeline() {
  const { store, session, playback, effects, actions } = useServices()
  // Pistes dépliées (◆) : par défaut, mémorisé.
  const [openPref, setOpenPref] = usePersistedText('ss.timeline.open', '1')
  const open = openPref === '1'
  const setOpen = (v: boolean) => setOpenPref(v ? '1' : '0')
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
  const timeView = useSession((s) => s.timeView)
  const { duration, fps } = timeline
  const frames = Math.max(1, Math.round(duration * fps))
  const frame = Math.min(frames - 1, Math.round(time * fps))
  // Fenêtre visible (zoom), en trames : curseur, remplissage et losanges s'y alignent.
  const [f0, f1] = frameWindow(timeView, duration, fps)
  const progress = Math.min(1, Math.max(0, (frame - f0) / (f1 - f0)))
  const zoomed = timeView !== null
  const scrubRef = useRef<HTMLDivElement>(null)
  const footerRef = useRef<HTMLElement>(null)
  const setView = (v: TimeView | null) => session.update({ timeView: v })

  // Sans calque sélectionné : les calques animés et leurs instants.
  const allLayers = useProject((p) => p.layers)
  const animated = useMemo(
    () =>
      flattenLayers(allLayers)
        .map((l) => ({ layer: l, times: [...new Set(animatedTracks(l).flatMap((tr) => keyframeTimes(tr.slot)))].sort((a, b) => a - b) }))
        .filter((x) => x.times.length),
    [allLayers],
  )
  // Vue d'ensemble sur la barre de temps : un losange par instant, tous calques confondus.
  const overview = useMemo(() => {
    const by = new Map<number, string[]>()
    for (const a of animated) for (const t of a.times) by.set(t, [...(by.get(t) ?? []), a.layer.id])
    return [...by.entries()].sort((a, b) => a[0] - b[0])
  }, [animated])
  const [rowsH, setRowsH] = usePersistedNumber('ss.timeline.rows', 140)
  const rowsRef = useRef<HTMLDivElement>(null)
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)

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
      // La sélection (lasso compris) peut porter sur un autre calque que l'actif.
      const id = s.keySelection?.layerId ?? s.activeLayerId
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
  // La tête de lecture qui sort de la fenêtre (lecture, flèches) tourne la page.
  useEffect(() => {
    const s = session.get()
    const v = revealTime(s.timeView, duration, fps, time)
    if (v !== s.timeView) session.update({ timeView: v })
  }, [session, time, duration, fps])

  // Molette sur la barre de temps ou une piste : zoom autour du pointeur ; Maj (ou défilement horizontal) : défiler.
  useEffect(() => {
    const el = footerRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null
      const track = scrubRef.current
      if (!track || !target?.closest('.scrub-track, .key-track')) return
      e.preventDefault()
      const { duration: d, fps: r } = store.get().timeline
      const s = session.get()
      const rect = track.getBoundingClientRect()
      const [a, b] = frameWindow(s.timeView, d, r).map((x) => x / r)
      const horizontal = e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)
      if (horizontal) {
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY
        session.update({ timeView: panView(s.timeView, d, r, (delta / Math.max(1, rect.width)) * (b - a)) })
        return
      }
      const anchor = a + ((e.clientX - rect.left) / Math.max(1, rect.width)) * (b - a)
      session.update({ timeView: zoomView(s.timeView, d, r, Math.exp(-e.deltaY * 0.002), anchor) })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [store, session])

  // + / − (sans modificateur) : zoom autour de la tête de lecture.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || isTextEntry()) return
      const zoomIn = e.key === '+' || e.key === '='
      if (!zoomIn && e.key !== '-') return
      e.preventDefault()
      const { duration: d, fps: r } = store.get().timeline
      const s = session.get()
      session.update({ timeView: zoomView(s.timeView, d, r, zoomIn ? 2 : 0.5, s.time) })
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [store, session])

  /** Bandeau de la fenêtre visible : glisser pour défiler. */
  const dragWindow = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !timeView) return
    e.preventDefault()
    e.stopPropagation()
    const width = e.currentTarget.parentElement!.getBoundingClientRect().width
    const x0 = e.clientX
    const start = timeView
    const move = (ev: PointerEvent) => setView(panView(start, duration, fps, ((ev.clientX - x0) / Math.max(1, width)) * duration))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Bord du haut des pistes : glisser pour changer leur hauteur. */
  const startResize = (e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    const y0 = e.clientY
    const h0 = rowsRef.current?.getBoundingClientRect().height ?? rowsH
    const move = (ev: PointerEvent) => setRowsH(Math.max(48, Math.min(window.innerHeight * 0.6, h0 + y0 - ev.clientY)))
    const up = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Glisser dans le vide des pistes : sélection au lasso (Maj : ajouter), clic : désélectionner. */
  const startMarquee = (e: React.PointerEvent<HTMLDivElement>) => {
    const box = rowsRef.current
    if (e.button !== 0 || !box || (e.target as HTMLElement).closest('.key, button')) return
    e.preventDefault()
    const r0 = box.getBoundingClientRect()
    const x0 = e.clientX
    const y0 = e.clientY
    const add = e.shiftKey || e.ctrlKey || e.metaKey
    let moved = false
    const rect = (ev: PointerEvent) => ({ left: Math.min(x0, ev.clientX), top: Math.min(y0, ev.clientY), right: Math.max(x0, ev.clientX), bottom: Math.max(y0, ev.clientY) })
    const move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 3) return
      moved = true
      const q = rect(ev)
      setMarquee({ x: q.left - r0.left, y: q.top - r0.top + box.scrollTop, w: q.right - q.left, h: q.bottom - q.top })
    }
    const up = (ev: PointerEvent) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      setMarquee(null)
      if (!moved) {
        if (!add) session.update({ keySelection: null })
        return
      }
      const q = rect(ev)
      const hits: { layerId: string; key: KeyRef }[] = []
      box.querySelectorAll<HTMLElement>('.key[data-t]').forEach((el) => {
        const b = el.getBoundingClientRect()
        const cx = b.left + b.width / 2
        const cy = b.top + b.height / 2
        if (cx < q.left || cx > q.right || cy < q.top || cy > q.bottom) return
        const ids = el.dataset.ids ? el.dataset.ids.split(',') : null
        hits.push({ layerId: el.dataset.layer!, key: { t: Number(el.dataset.t), ids } })
      })
      if (!hits.length) {
        if (!add) session.update({ keySelection: null })
        return
      }
      // Une sélection porte sur un calque : celui qui a le plus d'images-clés dans le lasso.
      const count = new Map<string, number>()
      for (const h of hits) count.set(h.layerId, (count.get(h.layerId) ?? 0) + 1)
      const layerId = [...count.entries()].sort((a, b) => b[1] - a[1])[0][0]
      const picked = hits.filter((h) => h.layerId === layerId).map((h) => h.key)
      const current = session.get().keySelection
      const base = add && current?.layerId === layerId ? current.keys : []
      const keys = [...base, ...picked.filter((k) => !base.some((b) => sameKey(b, k)))]
      session.update({ keySelection: { layerId, keys } })
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  /** Losange de la vue d'ensemble : aller à l'instant ; un seul calque → le sélectionner. */
  const pickOverview = (t: number, layerIds: string[]) => {
    playback.seek(t)
    if (layerIds.length === 1) session.update({ activeLayerId: layerIds[0] })
  }
  const layerName = (id: string) => animated.find((a) => a.layer.id === id)?.layer.name ?? id
  const rowCount = layer ? tracks.length : animated.length

  const keyTitle = (t: number) =>
    tracks
      .filter((tr) => keyframeTimes(tr.slot).some((k) => Math.abs(k - t) < 1e-4))
      .map((tr) => `${label(tr.id)} : ${formatTrackValue(tr.slot, t)}`)
      .concat(formatTime(t, fps))
      .join('\n')

  return (
    <footer className="timeline" ref={footerRef}>
      {open && rowCount ? (
        <>
          <div className="tl-resize" title="Glisser : hauteur des pistes" onPointerDown={startResize} />
          <div className="key-rows" ref={rowsRef} style={{ height: rowsH }} onPointerDown={startMarquee}>
            {layer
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
              : animated.map(({ layer: l, times }) => (
                  // Aucun calque sélectionné : une piste par calque animé (clic sur le nom = le sélectionner).
                  <div key={l.id} className="key-row">
                    <button className="key-label layer-pick" title="Sélectionner le calque" onClick={() => session.update({ activeLayerId: l.id })}>
                      {l.name}
                    </button>
                    <div className="key-track">
                      {times.map((t) => (
                        <KeyMark key={t} t={t} layerId={l.id} ids={null} active={onKey(t)} ease={layerKeyEase(l, t)} title={`${l.name} · ${formatTime(t, fps)}`} />
                      ))}
                    </div>
                  </div>
                ))}
            {marquee ? <div className="marquee" style={{ left: marquee.x, top: marquee.y, width: marquee.w, height: marquee.h }} /> : null}
          </div>
        </>
      ) : null}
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
          className={`icon-btn${open && rowCount ? ' on' : ''}`}
          title={layer ? 'Images-clés par paramètre' : 'Images-clés par calque'}
          disabled={!rowCount}
          onClick={() => setOpen(!open)}
        >
          <Icon name="diamond" size={16} />
        </button>
        <button className="icon-btn" title="Ajouter un son" onClick={() => void actions.addAudio()}>
          <Icon name="music" size={16} />
        </button>
      </div>
      <div className="tc">
        <span>{formatTime(time, fps)}</span>
        <span className="tc-dim">/ {formatTime(duration, fps)}</span>
      </div>
      <div className="scrub-track" ref={scrubRef}>
        <div className="track-fill" style={{ width: `${progress * 100}%` }} />
        {zoomed ? (
          <div className="tl-window" title="Partie visible · double-clic : toute la durée" onDoubleClick={() => setView(null)}>
            <div
              style={{ left: `${((f0 / fps) / duration) * 100}%`, width: `${(((f1 - f0) / fps) / duration) * 100}%` }}
              onPointerDown={dragWindow}
            />
          </div>
        ) : null}
        {layer
          ? keys.map((t) => <KeyMark key={t} t={t} layerId={layer.id} ids={null} active={onKey(t)} ease={layerKeyEase(layer, t)} title={keyTitle(t)} />)
          : overview.map(([t, ids]) => {
              const pos = (t * fps - f0) / (f1 - f0)
              if (pos < -1e-6 || pos > 1 + 1e-6) return null
              return (
                <button
                  key={t}
                  className={`key ghost${onKey(t) ? ' on' : ''}`}
                  style={{ left: `${pos * 100}%` }}
                  title={`${ids.map(layerName).join(', ')} · ${formatTime(t, fps)}`}
                  onPointerDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                    pickOverview(t, ids)
                  }}
                />
              )
            })}
        <input
          type="range"
          min={f0}
          max={f1}
          step={1}
          value={Math.min(f1, Math.max(f0, frame))}
          onChange={(e) => playback.seek(Number(e.target.value) / fps)}
        />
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
      <SoundTracks />
    </footer>
  )
}
