// Réglages d'un calque média : placement sur le canevas (animable), découpe
// d'une vidéo, développement d'une photo (appliqué au décodage, avant les
// effets) ; en bas, les infos du fichier (seulement celles présentes).
// Sans calque sélectionné : le canevas fixe (format, fond).

import { useEffect, useState } from 'react'

import { valueAt } from '../document/animation'
import { canvasLabel, setCanvasProps, setPlacement, setPlacementFit, setPlacementSlot, type PlacementKey } from '../document/canvas'
import { canPlace, mainVideo, setDevelop, setDuration, setVideoStart, videoStart } from '../document/media'
import type { NumberParam } from '../document/params'
import type { Animated, MediaLayer, ParamSlot } from '../document/types'
import type { MediaInfo } from '../platform/types'
import { CanvasDialog } from './CanvasDialog'
import { InspectorHead } from './InspectorHead'
import { ColorField } from './params/ColorPicker'
import { Choice, Row, Scrub } from './params/fields'
import { KeyframeButton, Section } from './params/ParamPanel'
import { useFrameTime, useProject, useRendererTick, useServices } from './services'

const DEVELOP: [key: 'exposure' | 'temperature' | 'tint', schema: NumberParam][] = [
  ['exposure', { type: 'number', label: 'Exposition', unit: 'IL', default: 0, min: -5, max: 5, step: 0.01 }],
  ['temperature', { type: 'number', label: 'Température', default: 0, min: -100, max: 100, step: 1 }],
  ['tint', { type: 'number', label: 'Teinte', default: 0, min: -100, max: 100, step: 1 }],
]

const num = (v: number, d = 1) => v.toLocaleString('fr-FR', { maximumFractionDigits: d })

function fileSize(bytes: number): string {
  if (bytes >= 1e9) return `${num(bytes / 1e9)} Go`
  if (bytes >= 1e6) return `${num(bytes / 1e6)} Mo`
  return `${num(bytes / 1e3, 0)} Ko`
}

/** « 2025:11:12 18:42:07 » → « 12 nov. 2025, 18:42 ». */
function exifDate(s: string): string {
  const m = s.match(/^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2})/)
  if (!m) return s
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])
  return `${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}, ${m[4]}:${m[5]}`
}

function duration(s: number): string {
  const m = Math.floor(s / 60)
  return `${m}:${Math.floor(s % 60)
    .toString()
    .padStart(2, '0')}`
}

function infoRows(i: MediaInfo, size: string | null): [string, string][] {
  const rows: [string, string | null | undefined][] = [
    ['Appareil', i.camera],
    ['Objectif', i.lens],
    ['Focale', i.focalLength ? `${num(i.focalLength)} mm` : null],
    ['Ouverture', i.aperture ? `f/${num(i.aperture)}` : null],
    ['Vitesse', i.shutter],
    ['ISO', i.iso ? String(i.iso) : null],
    ['Correction', i.exposureBias ? `${i.exposureBias > 0 ? '+' : ''}${num(i.exposureBias)} IL` : null],
    ['Mode', i.program],
    ['Flash', i.flash ? 'Déclenché' : null],
    ['Date', i.date ? exifDate(i.date) : null],
    ['Durée', i.duration ? duration(i.duration) : null],
    ['Cadence', i.fps ? `${num(i.fps, 2)} i/s` : null],
    ['Codec', i.codec ? i.codec.toUpperCase() : null],
    ['Son', i.hasAudio === undefined || i.hasAudio === null ? null : i.hasAudio ? 'Oui' : 'Non'],
    ['Taille', size],
    ['Fichier', `${i.format} · ${fileSize(i.fileSize)}`],
    ['GPS', i.gps ? `${i.gps[0].toFixed(5)}, ${i.gps[1].toFixed(5)}` : null],
    ['Auteur', i.artist],
  ]
  return rows.filter((r): r is [string, string] => !!r[1])
}

/** Réglages d'affichage de chaque valeur de placement (l'échelle est affichée en %). */
function placementFields(w: number, h: number): [key: PlacementKey, schema: NumberParam, toUi: (v: number) => number, fromUi: (v: number) => number, reset: number][] {
  const id = (v: number) => v
  const m = Math.max(w, h, 1)
  return [
    ['x', { type: 'number', label: 'X', unit: 'px', default: 0, min: -m, max: m, step: 1 }, id, id, 0],
    ['y', { type: 'number', label: 'Y', unit: 'px', default: 0, min: -m, max: m, step: 1 }, id, id, 0],
    ['scale', { type: 'number', label: 'Échelle', unit: '%', default: 100, min: 10, max: 1000, step: 0.1, scale: 'log' }, (v) => v * 100, (v) => v / 100, 1],
    ['rotation', { type: 'number', label: 'Rotation', unit: '°', default: 0, min: -180, max: 180, step: 0.1 }, id, id, 0],
  ]
}

/** Remplir / ajuster, puis position / échelle / rotation (animables). */
function PlacementSection({ layer }: { layer: MediaLayer }) {
  const { store, renderer } = useServices()
  const time = useFrameTime()
  const pl = layer.placement
  const st = renderer.stats()
  return (
    <Section title="Placement">
      <Row label="Mode" onReset={() => store.apply('Remplir', (p) => setPlacementFit(p, layer.id, 'fill'))}>
        <Choice
          value={pl.fit}
          options={[
            { value: 'fill', label: 'Remplir' },
            { value: 'fit', label: 'Ajuster' },
          ]}
          onChange={(v) => store.apply(v === 'fit' ? 'Ajuster' : 'Remplir', (p) => setPlacementFit(p, layer.id, v as 'fill' | 'fit'))}
        />
      </Row>
      {placementFields(st.fullWidth, st.fullHeight).map(([k, schema, toUi, fromUi, reset]) => {
        const slot = pl[k] as ParamSlot
        const value = Number(valueAt(slot, time))
        const set = (v: number) =>
          store.apply(`Placement : ${schema.label}`, (p) => setPlacement(p, layer.id, { [k]: v }, time), { coalesce: `placement:${layer.id}:${k}` })
        return (
          <Row
            key={k}
            label={schema.label}
            onReset={() => set(reset)}
            trailing={
              <KeyframeButton
                slot={slot}
                time={time}
                value={value}
                onSlot={(next) => store.apply(`Image-clé ${schema.label}`, (p) => setPlacementSlot(p, layer.id, k, next as number | Animated<number>))}
              />
            }
          >
            <Scrub schema={schema} value={toUi(value)} onChange={(v) => set(fromUi(v))} />
          </Row>
        )
      })}
    </Section>
  )
}

/**
 * Passage de la vidéo gardé : début dans le fichier ; pour la vidéo
 * principale, durée (= celle de la timeline). Les autres vidéos glissent.
 */
function TrimSection({ layer }: { layer: MediaLayer & { media: { kind: 'video' } } }) {
  const { store } = useServices()
  const duration = useProject((p) => p.timeline.duration)
  const fps = useProject((p) => p.timeline.fps)
  const fixed = useProject((p) => !!p.timeline.fixed)
  const main = useProject((p) => mainVideo(p)?.id === layer.id)
  const start = videoStart(layer)
  const length = layer.media.info.duration
  const step = 1 / Math.max(1, Math.round(fps))
  // Principale : durée fixe → le passage glisse ; sinon la fin reste en place.
  const startMax = !main ? length - 0.1 : fixed ? length - duration : start + duration - 0.1
  const startSchema: NumberParam = { type: 'number', label: 'Début', unit: 's', default: 0, min: 0, max: Math.max(step, startMax), step }
  const durationSchema: NumberParam = { type: 'number', label: 'Durée', unit: 's', default: length, min: 0.1, max: Math.max(0.1, length - start), step }
  const setStart = (v: number) => store.apply('Début de la vidéo', (p) => setVideoStart(p, layer.id, v), { coalesce: `video:start:${layer.id}` })
  const setLength = (v: number) => store.apply('Durée', (p) => setDuration(p, v), { coalesce: 'video:duration' })
  return (
    <Section title="Découpe">
      <Row label="Début" onReset={() => setStart(0)}>
        <Scrub schema={startSchema} value={start} onChange={setStart} />
      </Row>
      {main ? (
        <Row label="Durée" onReset={() => setLength(length - start)}>
          <Scrub schema={durationSchema} value={duration} onChange={setLength} />
        </Row>
      ) : null}
      <p className="trim-bar" title={`${duration.toFixed(2)} s sur ${length.toFixed(2)} s`}>
        <span style={{ left: `${(start / length) * 100}%`, width: `${(Math.max(0, Math.min(duration, length - start)) / length) * 100}%` }} />
      </p>
    </Section>
  )
}

function DevelopSection({ layer }: { layer: MediaLayer & { media: { kind: 'image' } } }) {
  const { store } = useServices()
  return (
    <Section title="Développement">
      {DEVELOP.map(([k, schema]) => {
        const set = (v: number) =>
          store.apply(`Développement : ${schema.label}`, (p) => setDevelop(p, layer.id, { [k]: v }), { coalesce: `develop:${layer.id}:${k}` })
        return (
          <Row key={k} label={schema.label} onReset={() => set(0)}>
            <Scrub schema={schema} value={layer.media.develop[k]} onChange={set} />
          </Row>
        )
      })}
    </Section>
  )
}

/** Sections propres à un calque média (avant la fusion, la progression et le masque). */
export function MediaSections({ layer }: { layer: MediaLayer }) {
  const placeable = useProject((p) => canPlace(p, layer))
  return (
    <>
      {placeable ? <PlacementSection layer={layer} /> : null}
      {layer.media.kind === 'video' ? <TrimSection layer={layer as MediaLayer & { media: { kind: 'video' } }} /> : null}
      {layer.media.kind === 'image' ? <DevelopSection layer={layer as MediaLayer & { media: { kind: 'image' } }} /> : null}
    </>
  )
}

/** Infos du fichier du calque (EXIF, vidéo). */
export function MediaInfoList({ layer }: { layer: MediaLayer }) {
  const { renderer, platform } = useServices()
  const path = layer.media.path
  const [info, setInfo] = useState<{ path: string; info: MediaInfo } | null>(null)
  useRendererTick()
  const dims = renderer.stats().mediaSizes[layer.id]

  useEffect(() => {
    let alive = true
    platform
      .mediaInfo(path)
      .then((i) => alive && setInfo({ path, info: i }))
      .catch((e) => console.warn('infos indisponibles', e))
    return () => {
      alive = false
    }
  }, [path, platform])

  const current = info && info.path === path ? info.info : null
  if (!current) return null
  return (
    <dl className="media-info">
      {infoRows(current, dims ? `${dims[0]} × ${dims[1]}` : null).map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd title={v}>{v}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Sans calque sélectionné : réglages du canevas fixe (format, fond). */
export function CanvasPanel() {
  const { store } = useServices()
  const canvas = useProject((p) => p.canvas)
  const [format, setFormat] = useState(false)
  if (!canvas) return null
  return (
    <div className="inspector source-inspector">
      <InspectorHead name="Canevas" kind={canvasLabel(canvas)} />
      <Section title="Canevas">
        <Row label="Format">
          <button className="color-btn" onClick={() => setFormat(true)}>
            <span className="hex-label">{canvasLabel(canvas)}</span>
          </button>
        </Row>
        <ColorField
          label="Fond"
          value={canvas.background}
          onChange={(hex) => store.apply('Fond du canevas', (p) => setCanvasProps(p, { background: hex }), { coalesce: 'canvas:background' })}
        />
      </Section>
      {format ? <CanvasDialog mode="format" onClose={() => setFormat(false)} /> : null}
    </div>
  )
}
