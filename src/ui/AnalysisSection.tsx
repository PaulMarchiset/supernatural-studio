// Section « Analyse » du panneau d'un calque dont l'effet déclare `analysis`
// (ex. Suivi) : bouton Analyser, progression, annulation, résumé. L'entrée
// analysée est celle du calque : la vidéo seule, ou le projet rendu jusqu'au
// calque (photo animée, calques en dessous) ; voir actions.analyzeLayer. Le résultat
// est écrit dans le paramètre json de l'effet (une annulation dans l'historique).
// L'analyse continue si on change de calque : son état vit hors du composant.

import { useMemo, useState, useSyncExternalStore } from 'react'

import { analysisInputKey, analysisSource, needsRenderedInput } from '../document/analysis'
import { setParam } from '../document/ops'
import type { AnalysisInfo, EffectAnalysis } from '../effects/contract'
import { Icon } from './icons'
import { Row } from './params/fields'
import { Section } from './params/ParamPanel'
import { useFrameTime, useProject, useServices } from './services'

interface Job {
  done: number
  total: number
  abort: AbortController
  error?: string
}

// Analyses en cours, par calque.
const jobs = new Map<string, Job>()
const listeners = new Set<() => void>()
let version = 0
const notify = () => {
  version++
  for (const l of listeners) l()
}
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

function asInfo(v: unknown): AnalysisInfo | null {
  return v && typeof v === 'object' && typeof (v as AnalysisInfo).file === 'string' ? (v as AnalysisInfo) : null
}

export function AnalysisSection({ layerId, analysis, value }: { layerId: string; analysis: EffectAnalysis; value: unknown }) {
  const { store, actions } = useServices()
  const time = useFrameTime()
  const project = useProject((p) => p)
  useSyncExternalStore(subscribe, () => version)
  const [error, setError] = useState<string | null>(null)
  const job = jobs.get(layerId)
  const info = asInfo(value)
  const path = analysisSource(project, layerId)
  // L'analyse correspond-elle encore à l'entrée du calque ?
  const current = useMemo(() => {
    if (!info || info.source !== path) return false
    const rendered = needsRenderedInput(project, layerId)
    if (!info.input) return !rendered
    return rendered && info.input === analysisInputKey(project, layerId)
  }, [info, path, project, layerId])

  const start = async () => {
    if (!path || jobs.has(layerId)) return
    setError(null)
    const j: Job = { done: 0, total: 0, abort: new AbortController() }
    jobs.set(layerId, j)
    notify()
    try {
      const r = await actions.analyzeLayer(
        layerId,
        analysis.kind,
        (done, total) => {
          j.done = done
          j.total = total
          notify()
        },
        j.abort.signal,
      )
      const result: AnalysisInfo = { ...r }
      store.apply('Analyse', (p) => setParam(p, layerId, analysis.param, result as never, time))
    } catch (e) {
      if (!j.abort.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      jobs.delete(layerId)
      notify()
    }
  }

  return (
    <Section title="Analyse">
      {job ? (
        <Row
          label="Entrée"
          trailing={
            <button className="icon-btn tiny" title="Annuler" onClick={() => job.abort.abort()}>
              <Icon name="x" size={14} />
            </button>
          }
        >
          <div className="progress">
            <div style={{ width: `${(job.done / Math.max(1, job.total)) * 100}%` }} />
            <span>{job.total ? `${job.done} / ${job.total}` : '…'}</span>
          </div>
        </Row>
      ) : (
        <Row
          label="Entrée"
          trailing={
            info ? (
              <button className="icon-btn tiny" title="Oublier l'analyse" onClick={() => store.apply('Oublier l’analyse', (p) => setParam(p, layerId, analysis.param, null, time))}>
                <Icon name="trash" size={14} />
              </button>
            ) : null
          }
        >
          <button className="primary" disabled={!path} title={path ? undefined : 'Source requise'} onClick={() => void start()}>
            {current ? 'Réanalyser' : 'Analyser'}
          </button>
        </Row>
      )}
      {current && info && !job ? (
        <Row label="">
          <span className="muted small">
            {info.frames} im · {info.shots} plans · {info.points} pts
          </span>
        </Row>
      ) : null}
      {info && !current && !job ? (
        <Row label="">
          <span className="muted small">Entrée modifiée</span>
        </Row>
      ) : null}
      {error ? <pre className="error-box">{error}</pre> : null}
    </Section>
  )
}
