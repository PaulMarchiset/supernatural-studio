// Réglages du son sélectionné dans la timeline : volume (dB), fondus, muet ;
// pour une piste ajoutée, aussi son placement (début, découpe) et la suppression.

import type { NumberParam } from '../document/params'
import { audioClips, clipLength, MAX_DB, MIN_DB, removeAudioClip, setVideoSound, updateAudioClip, videoSound, type SoundSettings } from '../document/audio'
import { InspectorHead } from './InspectorHead'
import { Icon } from './icons'
import { Row, Scrub, Toggle } from './params/fields'
import { Section } from './params/ParamPanel'
import { useProject, useServices } from './services'

const VOLUME: NumberParam = { type: 'number', label: 'Volume', unit: 'dB', default: 0, min: MIN_DB, max: MAX_DB, step: 0.1 }
const seconds = (label: string, max: number): NumberParam => ({ type: 'number', label, unit: 's', default: 0, min: 0, max: Math.max(0.01, max), step: 0.01 })

export function SoundPanel({ id }: { id: string }) {
  const { store, session } = useServices()
  const project = useProject((p) => p)
  const clip = id === 'video' ? null : audioClips(project).find((c) => c.id === id)
  if (id !== 'video' && !clip) return null
  const settings: SoundSettings = clip ?? videoSound(project)
  const length = clip ? clipLength(clip) : project.timeline.duration
  const set = (label: string, patch: Partial<SoundSettings & { start: number; in: number; length: number }>) =>
    store.apply(label, (p) => (clip ? updateAudioClip(p, clip.id, patch) : setVideoSound(p, patch)), { coalesce: `sound:${id}:${Object.keys(patch).join(',')}` })

  return (
    <div className="inspector">
      <InspectorHead
        name={clip ? clip.name : 'Son de la vidéo'}
        kind="Son"
        trailing={
          clip ? (
            <button
              className="icon-btn tiny"
              title="Supprimer le son"
              onClick={() => {
                store.apply('Supprimer le son', (p) => removeAudioClip(p, clip.id))
                session.update({ selectedSound: null })
              }}
            >
              <Icon name="trash" size={14} />
            </button>
          ) : null
        }
      />
      <Section title="Son">
        <Row label="Muet">
          <Toggle value={settings.muted} onChange={(v) => set('Muet', { muted: v })} />
        </Row>
        <Row label="Volume">
          <Scrub schema={VOLUME} value={settings.volume} onChange={(v) => set('Volume', { volume: v })} />
        </Row>
        <Row label="Fondu d'entrée">
          <Scrub schema={seconds("Fondu d'entrée", length / 2)} value={settings.fadeIn} onChange={(v) => set("Fondu d'entrée", { fadeIn: v })} />
        </Row>
        <Row label="Fondu de sortie">
          <Scrub schema={seconds('Fondu de sortie', length / 2)} value={settings.fadeOut} onChange={(v) => set('Fondu de sortie', { fadeOut: v })} />
        </Row>
        {clip ? (
          <>
            <Row label="Début">
              <Scrub schema={seconds('Début', project.timeline.duration)} value={clip.start} onChange={(v) => set('Début du son', { start: v })} />
            </Row>
            <Row label="Découpe">
              <Scrub schema={seconds('Découpe', clip.duration)} value={clip.in} onChange={(v) => set('Découpe du son', { in: v, length: Math.min(length, clip.duration - v) })} />
            </Row>
            <Row label="Longueur">
              <Scrub schema={seconds('Longueur', clip.duration - clip.in)} value={length} onChange={(v) => set('Longueur du son', { length: Math.max(0.01, v) })} />
            </Row>
            <p className="sound-path" title={clip.path}>
              {clip.path}
            </p>
          </>
        ) : null}
      </Section>
    </div>
  )
}
