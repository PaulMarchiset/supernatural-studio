// Panneau généré à partir d'un schéma de paramètres. Les paramètres sans
// groupe vont dans la première section ; chaque `group` du schéma devient une
// section repliable.

import { useState } from 'react'

import { isAnimated, keyframeAt, removeKeyframe, setKeyframe, valueAt } from '../../document/animation'
import { isAnimatableSchema, isParamVisible, type ParamSchema, type ParamSchemaMap, type ParamValue, type Vec2 } from '../../document/params'
import type { ParamSlot, Project } from '../../document/types'
import { Icon } from '../icons'
import { ColorField } from './ColorPicker'
import { Dropdown } from './Dropdown'
import { Choice, Row, Scrub, Toggle } from './fields'
import { CubeField } from './CubeField'
import { CurveField } from './CurveField'
import { GradientField, PaletteField } from './PaletteField'
import { FontField } from './FontField'

export function KeyframeButton({ slot, time, value, onSlot }: { slot: ParamSlot; time: number; value: ParamValue; onSlot: (s: ParamSlot) => void }) {
  const animated = isAnimated(slot)
  const onKey = !!keyframeAt(slot, time)
  return (
    <button
      className={`kf${animated ? ' animated' : ''}${onKey ? ' on' : ''}`}
      title={onKey ? "Supprimer l'image-clé" : animated ? 'Ajouter une image-clé' : 'Animer'}
      onClick={() => onSlot(onKey ? removeKeyframe(slot, time) : setKeyframe(slot, time, value))}
    >
      <Icon name="diamond" size={12} />
    </button>
  )
}

/** Section repliable, titre en capitales. */
export function Section({ title, children, defaultOpen = true }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen)
  return (
    <section className={`section${open ? '' : ' closed'}`}>
      <button className="section-head" onClick={() => setOpen(!open)}>
        <span>{title}</span>
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
      </button>
      {open ? <div className="section-body">{children}</div> : null}
    </section>
  )
}

function Field({
  schema,
  slot,
  time,
  project,
  onChange,
  onSlot,
}: {
  schema: ParamSchema
  slot: ParamSlot
  time: number
  project?: Project
  onChange: (v: ParamValue) => void
  onSlot?: (s: ParamSlot) => void
}) {
  const value = valueAt(slot, time) ?? schema.default
  const kf = onSlot && isAnimatableSchema(schema) ? <KeyframeButton slot={slot} time={time} value={value} onSlot={onSlot} /> : null
  const reset = () => onChange(structuredClone(schema.default) as ParamValue)
  const row = (control: React.ReactNode, wide = false) => (
    <Row label={schema.label} help={schema.help} onReset={reset} trailing={kf} wide={wide}>
      {control}
    </Row>
  )

  switch (schema.type) {
    case 'number':
    case 'int':
      return row(<Scrub schema={schema} value={Number(value)} onChange={onChange} />)
    case 'bool':
      return row(<Toggle value={Boolean(value)} onChange={onChange} />)
    case 'enum':
      return row(<Choice value={String(value)} options={schema.options} onChange={onChange} />)
    case 'color':
      return <ColorField label={schema.label} value={String(value)} onChange={onChange} trailing={kf} />
    case 'palette':
      return row(<PaletteField schema={schema} value={value as string[]} onChange={onChange} />, true)
    case 'gradient':
      return row(<GradientField value={value as never} onChange={onChange} />, true)
    case 'point': {
      const p = value as Vec2
      const axis = (i: 0 | 1) => (
        <Scrub
          schema={{ type: 'number', label: i ? 'y' : 'x', default: 0.5, min: 0, max: 1, step: 0.001 }}
          value={p[i]}
          onChange={(v) => onChange(i === 0 ? [v, p[1]] : [p[0], v])}
        />
      )
      return row(
        <div className="pair">
          {axis(0)}
          {axis(1)}
        </div>,
      )
    }
    case 'points': {
      const pts = value as Vec2[]
      const max = schema.maxItems ?? 8
      return row(
        <div className="points">
          {pts.map((p, j) => (
            <div className="pair" key={j}>
              {[0, 1].map((i) => (
                <Scrub
                  key={i}
                  schema={{ type: 'number', label: '', default: 0.5, min: 0, max: 1, step: 0.001 }}
                  value={p[i]}
                  onChange={(v) => onChange(pts.map((q, n) => (n === j ? ((i === 0 ? [v, q[1]] : [q[0], v]) as Vec2) : q)))}
                />
              ))}
              <button className="icon-btn tiny" onClick={() => onChange(pts.filter((_, n) => n !== j))} title="Retirer">
                <Icon name="minus" size={14} />
              </button>
            </div>
          ))}
          <button className="icon-btn tiny" disabled={pts.length >= max} onClick={() => onChange([...pts, [0.5, 0.5]])} title="Ajouter">
            <Icon name="plus" size={14} />
          </button>
        </div>,
        true,
      )
    }
    case 'curve':
      return row(<CurveField value={value} onChange={onChange} />, true)
    case 'asset': {
      if (schema.import === 'cube') return row(<CubeField value={(value as string | null) ?? null} onChange={onChange} />)
      const assets = Object.values(project?.assets ?? {})
      return row(
        <Dropdown
          value={String(value ?? '')}
          options={[{ value: '', label: '—' }, ...assets.map((a) => ({ value: a.id, label: `${a.width}×${a.height}` }))]}
          onChange={(v) => onChange(v || null)}
        />,
      )
    }
    case 'text':
      return row(
        schema.font ? (
          <FontField value={String(value)} onChange={onChange} />
        ) : schema.multiline ? (
          <textarea className="text" value={String(value)} onChange={(e) => onChange(e.target.value)} rows={3} />
        ) : (
          <input className="text" type="text" value={String(value)} onChange={(e) => onChange(e.target.value)} />
        ),
        !!schema.multiline,
      )
    case 'json':
      return null
  }
}

interface Props {
  schema: ParamSchemaMap
  slots: Record<string, ParamSlot>
  /** Temps courant (aligné sur la trame) ; absent = pas d'animation (options d'outil). */
  time?: number
  project?: Project
  /** Une seule ligne compacte (barre d'options d'outil). */
  inline?: boolean
  onChange: (key: string, value: ParamValue) => void
  onSlot?: (key: string, slot: ParamSlot) => void
}

export function ParamPanel({ schema, slots, time = 0, project, inline, onChange, onSlot }: Props) {
  const resolved: Record<string, unknown> = {}
  for (const k of Object.keys(schema)) resolved[k] = valueAt(k in slots ? slots[k] : schema[k].default, time)

  const groups = new Map<string, string[]>()
  for (const k of Object.keys(schema)) {
    if (!isParamVisible(schema, k, resolved)) continue
    const g = schema[k].group ?? ''
    groups.set(g, [...(groups.get(g) ?? []), k])
  }

  const fields = (keys: string[]) =>
    keys.map((k) => (
      <Field
        key={k}
        schema={schema[k]}
        slot={k in slots ? slots[k] : schema[k].default}
        time={time}
        project={project}
        onChange={(v) => onChange(k, v)}
        onSlot={onSlot ? (slot) => onSlot(k, slot) : undefined}
      />
    ))

  if (inline) return <div className="params-inline">{fields([...groups.values()].flat())}</div>

  return (
    <>
      {/* Réglages sans groupe : directement sous l'en-tête, sans titre. */}
      {[...groups].map(([g, keys]) =>
        g ? (
          <Section key={g} title={g}>
            {fields(keys)}
          </Section>
        ) : (
          <div key="_" className="section-body">
            {fields(keys)}
          </div>
        ),
      )}
    </>
  )
}
