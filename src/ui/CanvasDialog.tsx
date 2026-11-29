// Nouveau projet (bouton Créer, Ctrl+N) ou format du canevas (« Recadrer au
// format… », « Format du canevas… », retour à la taille du média). Fenêtre en
// paysage : à gauche l'aperçu du canevas — sa forme, son fond, et un média
// d'exemple rempli ou ajusté — ; à droite les choix, numérotés dans l'ordre :
// format, durée, remplissage. Format libre en px ou en cm + dpi.

import { useState } from 'react'

import {
  baseScale,
  CANVAS_PRESETS,
  canvasLabel,
  clampCanvasSize,
  cmToPx,
  createCanvas,
  DEFAULT_BACKGROUND,
  MAX_CANVAS_SIZE,
  pxToCm,
  setCanvas,
  setPlacementFit,
} from '../document/canvas'
import { mediaLayers } from '../document/media'
import type { MediaPlacement } from '../document/types'
import { ColorField } from './params/ColorPicker'
import { Dropdown } from './params/Dropdown'
import { Choice, Row } from './params/fields'
import { useServices } from './services'

const DPIS = [72, 150, 240, 300, 360]
/** Rapport affiché sur chaque vignette (le nom complet est dans l'infobulle). */
const RATIOS: Record<string, string> = {
  square: '1:1',
  portrait: '4:5',
  story: '9:16',
  landscape: '16:9',
}
/** Durées proposées : celle du média placé (null), ou fixe en secondes. */
const DURATIONS: [seconds: number | null, label: string][] = [
  [null, 'Média'],
  [10, '10 s'],
  [15, '15 s'],
  [30, '30 s'],
  [60, '60 s'],
]
const FITS = [
  { value: 'fill', label: 'Remplir' },
  { value: 'fit', label: 'Ajuster' },
]
/** Côté (px) de la case où l'aperçu dessine le canevas. */
const PREVIEW_BOX = 320
/** Média d'exemple de l'aperçu quand aucun n'est ouvert : une photo 3:2. */
const SAMPLE: [number, number] = [6000, 4000]

/** Vignette : la forme du format dans une case carrée, son rapport dessous. */
function Tile({
  on,
  label,
  title,
  w,
  h,
  dashed,
  onClick,
}: {
  on: boolean
  label: string
  title: string
  w: number
  h: number
  dashed?: boolean
  onClick: () => void
}) {
  const k = 56 / Math.max(w, h, 1)
  return (
    <button className={`nc-tile${on ? ' on' : ''}`} onClick={onClick} title={title}>
      <span
        className={`nc-tile-shape${dashed ? ' dashed' : ''}`}
        style={{
          width: `${Math.max(8, w * k)}%`,
          height: `${Math.max(8, h * k)}%`,
        }}
      />
      <span className="nc-tile-label">{label}</span>
    </button>
  )
}

/** Champ numérique : validé à la sortie du champ ou avec Entrée. */
function NumField({ value, onChange, digits = 0 }: { value: number; onChange: (v: number) => void; digits?: number }) {
  const shown = value.toLocaleString('fr-FR', {
    maximumFractionDigits: digits,
    useGrouping: false,
  })
  return (
    <input
      key={shown}
      className="scrub-input"
      defaultValue={shown}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        const v = Number.parseFloat(e.target.value.replace(',', '.'))
        if (Number.isFinite(v) && v > 0) onChange(v)
        else e.target.value = shown
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}

/**
 * Aperçu : le canevas à sa proportion, rempli de sa couleur de fond, et un
 * média d'exemple placé en remplir ou ajuster (fond autour). Le
 * média est rogné au bord du canevas.
 */
function Preview({ w, h, media, fit, background }: { w: number; h: number; media: [number, number]; fit: MediaPlacement['fit'] | null; background: string }) {
  const [mw, mh] = media
  const s = fit ? baseScale(fit, mw, mh, w, h) : 1
  const rw = fit ? ((mw * s) / w) * 100 : 100
  const rh = fit ? ((mh * s) / h) * 100 : 100
  // Le grand côté du canevas occupe toujours la même case : la fenêtre garde sa taille.
  const k = PREVIEW_BOX / Math.max(w, h)
  const rect = {
    width: `${rw}%`,
    height: `${rh}%`,
    left: `${(100 - rw) / 2}%`,
    top: `${(100 - rh) / 2}%`,
  }
  return (
    <div className="nc-stage">
      <div className="nc-canvas" style={{ width: Math.max(4, w * k), height: Math.max(4, h * k) }}>
        <div className="nc-clip" style={{ background }}>
          <span className="nc-media" style={rect} />
        </div>
      </div>
    </div>
  )
}

export function CanvasDialog({ mode, onClose }: { mode: 'new' | 'format'; onClose: () => void }) {
  const { actions, store, session, renderer } = useServices()
  const existing = mode === 'format' ? store.get().canvas : null
  const st = renderer.stats()
  const hasMedia = st.mediaWidth > 0
  const [choice, setChoice] = useState<string>(existing?.preset ?? 'square')
  const [unit, setUnit] = useState<'px' | 'cm'>(existing?.dpi ? 'cm' : 'px')
  const [dpi, setDpi] = useState(existing?.dpi ?? 300)
  // Format libre, toujours gardé en pixels.
  const [custom, setCustom] = useState<[number, number]>(
    existing ? [existing.width, existing.height] : hasMedia ? [st.mediaWidth, st.mediaHeight] : [1080, 1080],
  )
  const [fit, setFit] = useState<MediaPlacement['fit']>(existing?.fit ?? 'fill')
  const [background, setBackground] = useState(existing?.background ?? DEFAULT_BACKGROUND)
  // Durée du nouveau projet : null = celle du média placé.
  const [seconds, setSeconds] = useState<number | null>(null)

  const preset = CANVAS_PRESETS.find((p) => p.id === choice)
  const toMedia = choice === 'media'
  const [w, h] = toMedia ? [st.mediaWidth, st.mediaHeight] : preset ? [preset.width, preset.height] : custom
  const media: [number, number] = hasMedia ? [st.mediaWidth, st.mediaHeight] : SAMPLE

  const apply = () => {
    if (mode === 'new') {
      actions.newCanvasProject(
        createCanvas({
          width: w,
          height: h,
          preset: choice,
          background,
          fit,
          dpi: !preset && unit === 'cm' ? dpi : undefined,
        }),
        seconds ?? undefined,
      )
      onClose()
      return
    }
    if (toMedia) store.apply('Taille du média', (p) => setCanvas(p, null))
    else {
      const next = createCanvas({
        width: w,
        height: h,
        preset: preset ? choice : 'custom',
        background,
        fit,
        dpi: !preset && unit === 'cm' ? dpi : undefined,
      })
      // Remplir / ajuster choisi ici : celui des médias placés ensuite, et de ceux déjà là.
      store.apply(existing ? 'Format du canevas' : 'Recadrer au format', (p) =>
        mediaLayers(p).reduce((q, l) => setPlacementFit(q, l.id, fit), setCanvas(p, next)),
      )
    }
    session.setView({ fit: true })
    onClose()
  }

  const setCm = (i: 0 | 1, cm: number) => setCustom((c) => (i === 0 ? [clampCanvasSize(cmToPx(cm, dpi)), c[1]] : [c[0], clampCanvasSize(cmToPx(cm, dpi))]))
  const setPx = (i: 0 | 1, px: number) => setCustom((c) => (i === 0 ? [clampCanvasSize(px), c[1]] : [c[0], clampCanvasSize(px)]))
  const fmt = (v: number) => v.toLocaleString('fr-FR', { maximumFractionDigits: 1 })

  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal nc" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
        <div className="nc-preview">
          <h3>{mode === 'new' ? 'Nouveau projet' : 'Format'}</h3>
          <Preview w={Math.max(1, w)} h={Math.max(1, h)} media={media} fit={toMedia ? null : fit} background={background} />
          <p className="nc-specs">
            <span>{canvasLabel({ width: w, height: h })} px</span>
            {mode === 'new' ? <span>{seconds === null ? 'Durée du média' : `${fmt(seconds)} s`}</span> : null}
            {!toMedia && Math.max(w, h) >= MAX_CANVAS_SIZE ? <span>max {MAX_CANVAS_SIZE}</span> : null}
          </p>
        </div>

        <div className="nc-side">
          <div className="nc-steps">
            <section className="nc-step">
              <h4>
                <span>01</span>Format
              </h4>
              <div className="nc-tiles">
                {existing && hasMedia ? (
                  <Tile
                    on={toMedia}
                    label="Média"
                    title={`Taille du média · ${canvasLabel({ width: st.mediaWidth, height: st.mediaHeight })}`}
                    w={st.mediaWidth}
                    h={st.mediaHeight}
                    onClick={() => setChoice('media')}
                  />
                ) : null}
                {CANVAS_PRESETS.map((p) => (
                  <Tile
                    key={p.id}
                    on={choice === p.id}
                    label={RATIOS[p.id] ?? p.label}
                    title={`${p.label} · ${canvasLabel(p)}`}
                    w={p.width}
                    h={p.height}
                    onClick={() => setChoice(p.id)}
                  />
                ))}
                <Tile
                  on={choice === 'custom'}
                  label="Libre"
                  title={`Libre · ${canvasLabel({ width: custom[0], height: custom[1] })}`}
                  w={custom[0]}
                  h={custom[1]}
                  dashed
                  onClick={() => setChoice('custom')}
                />
              </div>
              {choice === 'custom' ? (
                <div className="nc-custom">
                  <Row label="Unité">
                    <Choice
                      value={unit}
                      options={[
                        { value: 'px', label: 'px' },
                        { value: 'cm', label: 'cm' },
                      ]}
                      onChange={(v) => setUnit(v as 'px' | 'cm')}
                    />
                  </Row>
                  {unit === 'px' ? (
                    <Row label="Taille">
                      <div className="pair">
                        <NumField value={custom[0]} onChange={(v) => setPx(0, v)} />
                        <span className="muted">×</span>
                        <NumField value={custom[1]} onChange={(v) => setPx(1, v)} />
                      </div>
                    </Row>
                  ) : (
                    <>
                      <Row label="Taille (cm)">
                        <div className="pair">
                          <NumField value={pxToCm(custom[0], dpi)} digits={1} onChange={(v) => setCm(0, v)} />
                          <span className="muted">×</span>
                          <NumField value={pxToCm(custom[1], dpi)} digits={1} onChange={(v) => setCm(1, v)} />
                        </div>
                      </Row>
                      <Row label="Résolution">
                        <Dropdown
                          value={String(dpi)}
                          options={DPIS.map((d) => ({
                            value: String(d),
                            label: `${d} dpi`,
                          }))}
                          // Même taille physique à la nouvelle résolution.
                          onChange={(v) => {
                            const next = Number(v)
                            setCustom((c) => [clampCanvasSize((c[0] * next) / dpi), clampCanvasSize((c[1] * next) / dpi)])
                            setDpi(next)
                          }}
                        />
                      </Row>
                    </>
                  )}
                </div>
              ) : null}
            </section>

            {mode === 'new' ? (
              <section className="nc-step">
                <h4>
                  <span>02</span>Durée
                </h4>
                <div className="nc-durations">
                  <div className="segments">
                    {DURATIONS.map(([v, label]) => (
                      <button
                        key={label}
                        className={v === seconds ? 'on' : ''}
                        title={v === null ? 'Celle de la vidéo placée' : undefined}
                        onClick={() => setSeconds(v)}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className={`nc-seconds${seconds !== null && !DURATIONS.some(([v]) => v === seconds) ? ' on' : ''}`} title="Autre durée (s)">
                    <NumField value={seconds ?? 20} digits={1} onChange={(v) => setSeconds(Math.max(0.1, Math.min(3600, v)))} />
                    <span>s</span>
                  </div>
                </div>
              </section>
            ) : null}

            {toMedia ? null : (
              <section className="nc-step">
                <h4>
                  <span>{mode === 'new' ? '03' : '02'}</span>Remplissage
                </h4>
                <Row label="Média">
                  <Choice value={fit} options={FITS} onChange={(v) => setFit(v as MediaPlacement['fit'])} />
                </Row>
                <ColorField label="Fond" value={background} onChange={setBackground} />
              </section>
            )}
          </div>
          <div className="modal-actions nc-actions">
            <button onClick={onClose}>Annuler</button>
            <button className="primary" onClick={apply}>
              {mode === 'new' ? 'Créer' : 'Appliquer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
