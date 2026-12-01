import { useRef, useState } from 'react'

import { Dropdown } from './params/Dropdown'
import { FontField } from './params/FontField'
import { usePersistedText } from './persist'
import { Row } from './params/fields'
import { useProject, useRendererTick, useServices, type ExportKind, type ExportOptions, type ExportProgress } from './services'
import { ModalClose } from './ModalClose'

const KINDS: { kind: ExportKind; label: string }[] = [
  { kind: 'png', label: 'PNG' },
  { kind: 'tiff', label: 'TIFF' },
  { kind: 'h264', label: 'MP4' },
  { kind: 'prores', label: 'ProRes' },
]

const DPIS = [72, 150, 240, 300, 360]

/** Une ligne de caractéristiques par format (pas de phrase). */
function specs(kind: ExportKind, depth: 16 | 32): string {
  if (kind === 'png') return '16 bits · sRGB · sans perte'
  if (kind === 'tiff') return depth === 32 ? '32 bits flottant · linéaire · sans perte' : '16 bits · sRGB · LZW sans perte'
  if (kind === 'h264') return 'H.264 · 8 bits 4:2:0 · Rec.709'
  return 'ProRes 422 HQ · 10 bits'
}

/** Année courante (au chargement de la fenêtre). */
const YEAR = new Date().getFullYear()

/** « © 2026 » devant les crédits (s'ils n'en ont pas déjà). */
function withCopyright(text: string, year = YEAR): string {
  const t = text.trim()
  return /^©/.test(t) ? t : `© ${year}${t ? ` ${t}` : ' '}`
}

const cm = (px: number, dpi: number) => ((px / dpi) * 2.54).toLocaleString('fr-FR', { maximumFractionDigits: 1 })

function Segments<T extends string | number>({
  value,
  options,
  onChange,
  disabled,
}: {
  value: T
  options: { value: T; label: string }[]
  onChange: (v: T) => void
  disabled?: boolean
}) {
  return (
    <div className="segments">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)} disabled={disabled}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function ExportDialog({ onClose }: { onClose: () => void }) {
  const { actions, renderer, platform } = useServices()
  const timeline = useProject((p) => p.timeline)
  useRendererTick()
  const { fullWidth, fullHeight } = renderer.stats()
  const [kind, setKind] = useState<ExportKind>('png')
  // Canevas saisi en cm : sa résolution d'impression par défaut.
  const canvasDpi = useProject((p) => p.canvas?.dpi)
  const [options, setOptions] = useState<ExportOptions>({ depth: 16, dpi: canvasDpi ?? 300 })
  // Crédits de l'auteur : mémorisés d'un export à l'autre.
  const [credit, setCredit] = usePersistedText('ss.export.credit')
  const [burnPref, setBurn] = usePersistedText('ss.export.burn', 'left')
  const [burnFont, setBurnFont] = usePersistedText('ss.export.font', 'Inter Tight Variable')
  const burn = (['none', 'left', 'center', 'right'].includes(burnPref) ? burnPref : 'left') as 'none' | 'left' | 'center' | 'right'
  const [progress, setProgress] = useState<ExportProgress | null>(null)
  const [result, setResult] = useState<{ ok: boolean; text: string; path?: string } | null>(null)
  const abort = useRef<AbortController | null>(null)
  const running = progress !== null && result === null
  const still = kind === 'png' || kind === 'tiff'
  const depth = kind === 'tiff' ? options.depth : 16

  const reveal = (path: string, folder: boolean) => {
    platform.reveal(path, folder).catch((e) => setResult({ ok: false, text: e instanceof Error ? e.message : String(e) }))
  }

  const start = async () => {
    abort.current = new AbortController()
    setResult(null)
    setProgress({ done: 0, total: 1 })
    try {
      const path = await actions.exportMedia(kind, { ...options, depth, credit: credit.trim() || undefined, burn: credit.trim() && burn !== 'none' ? burn : null, burnFont }, setProgress, abort.current.signal)
      if (path) setResult({ ok: true, text: path, path })
      else {
        setProgress(null)
        setResult(null)
      }
    } catch (e) {
      setResult({ ok: false, text: e instanceof Error ? e.message : String(e) })
    }
  }

  return (
    <div className="modal-back" onClick={() => !running && onClose()}>
      <div className="modal" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.key === 'Escape' && !running && onClose()}>
        <ModalClose onClose={onClose} disabled={running} />
        <h3>Exporter</h3>
        <div className="modal-body">
          <Row label="Format">
            <Segments value={kind} options={KINDS.map((k) => ({ value: k.kind, label: k.label }))} onChange={(k) => {
                setKind(k)
                setResult(null)
                setProgress(null)
              }}
              disabled={running} />
          </Row>
          {kind === 'tiff' ? (
            <Row label="Profondeur">
              <Segments
                value={options.depth}
                options={[
                  { value: 16, label: '16 bits' },
                  { value: 32, label: '32 bits' },
                ]}
                onChange={(d) => setOptions((o) => ({ ...o, depth: d }))}
                disabled={running}
              />
            </Row>
          ) : null}
          {still ? (
            <Row label="Impression">
              <div className="export-print">
                <Dropdown
                  value={String(options.dpi)}
                  options={DPIS.map((d) => ({ value: String(d), label: `${d} dpi` }))}
                  onChange={(v) => setOptions((o) => ({ ...o, dpi: Number(v) }))}
                />
                {fullWidth > 0 ? (
                  <span className="export-size">
                    {cm(fullWidth, options.dpi)} × {cm(fullHeight, options.dpi)} cm
                  </span>
                ) : null}
              </div>
            </Row>
          ) : null}
          <Row label="Crédits">
            <div className="credit-field">
              <input
                className="text"
                type="text"
                value={credit}
                placeholder={`© ${YEAR} Nom`}
                maxLength={200}
                disabled={running}
                title="Auteur et copyright, écrits dans les métadonnées du fichier"
                onChange={(e) => setCredit(e.target.value)}
              />
              <button
                className="icon-btn"
                title="Ajouter « © année » au début"
                disabled={running || /^\s*©/.test(credit)}
                onClick={() => setCredit(withCopyright(credit))}
              >
                ©
              </button>
            </div>
          </Row>
          {credit.trim() ? (
            <Row label="Sur l'image">
              <Segments
                value={burn}
                options={[
                  { value: 'none', label: 'Non' },
                  { value: 'left', label: '◣' },
                  { value: 'center', label: '▂' },
                  { value: 'right', label: '◢' },
                ]}
                onChange={setBurn}
                disabled={running}
              />
            </Row>
          ) : null}
          {credit.trim() && burn !== 'none' ? (
            <Row label="Police">
              <FontField value={burnFont} onChange={setBurnFont} />
            </Row>
          ) : null}
          <p className="export-specs">
            {fullWidth > 0 ? `${fullWidth} × ${fullHeight} px · ` : ''}
            {specs(kind, depth)}
            {still ? '' : ` · ${Math.round(timeline.duration * timeline.fps)} trames · ${timeline.fps} i/s`}
          </p>
        </div>
        {progress ? (
          <div className="progress">
            <div style={{ width: `${(progress.done / Math.max(1, progress.total)) * 100}%` }} />
            <span>{progress.message ?? `${progress.done} / ${progress.total}`}</span>
          </div>
        ) : null}
        {result ? <p className={result.ok ? 'ok' : 'error-box'}>{result.text}</p> : null}
        <div className={`modal-actions${result?.path ? '' : ' one'}`}>
          {running ? (
            <button onClick={() => abort.current?.abort()}>Annuler l'export</button>
          ) : result?.path ? (
            <>
              <button onClick={() => reveal(result.path!, true)}>Dossier</button>
              <button className="primary" onClick={() => reveal(result.path!, false)}>
                Ouvrir
              </button>
            </>
          ) : (
            <button className="primary" onClick={() => void start()}>
              Exporter…
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
