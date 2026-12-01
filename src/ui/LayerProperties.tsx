// Réglages d'un calque : paramètres de l'effet (sections par groupe) ou du
// média (placement, découpe, développement), fusion, masque. Le nom se
// renomme directement dans l'en-tête.

import { useEffect, useRef, useState } from 'react'

import { isAnimated, keyframeAt, removeKeyframe, setKeyframe, valueAt } from '../document/animation'
import { createFade, resolveFade, setFade } from '../document/fade'
import { mediaKindLabel } from '../document/media'
import type { NumberParam } from '../document/params'
import { removeMask, setBlend, setGroupIsolate, setLayerProps, setOpacity, setOpacitySlot, setParam, setParamSlot, upsertMask } from '../document/ops'
import { BLEND_LABELS, BLEND_MODES, type BlendMode, type Layer, type LayerFade, type Mask } from '../document/types'
import { uid } from '../lib/util'
import { AnalysisSection } from './AnalysisSection'
import { InspectorHead } from './InspectorHead'
import { Icon } from './icons'
import { Dropdown } from './params/Dropdown'
import { Choice, Row, Scrub, Toggle } from './params/fields'
import { KeyframeButton, ParamPanel, Section } from './params/ParamPanel'
import { PresetButton } from './PresetMenu'
import { MediaInfoList, MediaSections } from './SourcePanel'
import { useFrameTime, useProject, useRendererTick, useServices } from './services'

const OPACITY: NumberParam = { type: 'number', label: 'Opacité', default: 1, min: 0, max: 1, step: 0.01, animatable: true }
const FEATHER: NumberParam = { type: 'number', label: 'Contour', unit: 'px', default: 0, min: 0, max: 400, step: 1 }

function MaskSection({ layerId, maskId, invert }: { layerId: string; maskId: string | null; invert: boolean }) {
  const { store } = useServices()
  const masks = useProject((p) => p.masks)
  const mask = maskId ? masks[maskId] : undefined
  const create = (kind: 'rect' | 'ellipse') => {
    const m: Mask = {
      id: uid('mask'),
      name: kind === 'rect' ? 'Rectangle' : 'Ellipse',
      kind: 'vector',
      feather: 40,
      shapes: [kind === 'rect' ? { type: 'rect', x: 0.25, y: 0.25, w: 0.5, h: 0.5 } : { type: 'ellipse', cx: 0.5, cy: 0.5, rx: 0.3, ry: 0.3 }],
    }
    store.apply('Nouveau masque', (p) => setLayerProps(upsertMask(p, m), layerId, { maskId: m.id }))
  }
  return (
    <Section title="Masque" defaultOpen={!!maskId}>
      <Row
        label="Masque"
        trailing={
          maskId ? (
            <button className="icon-btn tiny" title="Supprimer ce masque" onClick={() => store.apply('Supprimer le masque', (p) => removeMask(p, maskId))}>
              <Icon name="trash" size={14} />
            </button>
          ) : null
        }
      >
        <div className="pair">
          <Dropdown
            value={maskId ?? ''}
            options={[{ value: '', label: 'Aucun' }, ...Object.values(masks).map((m) => ({ value: m.id, label: m.name }))]}
            onChange={(v) => store.apply('Masque', (p) => setLayerProps(p, layerId, { maskId: v || null }))}
          />
          <button className="icon-btn tiny" title="Nouveau masque rectangle" onClick={() => create('rect')}>
            <Icon name="square" size={14} />
          </button>
        </div>
      </Row>
      {maskId ? (
        <Row label="Inverser">
          <Toggle value={invert} onChange={(v) => store.apply('Inverser le masque', (p) => setLayerProps(p, layerId, { maskInvert: v }))} />
        </Row>
      ) : null}
      {mask?.kind === 'vector' ? (
        <Row label={FEATHER.label}>
          <Scrub
            schema={FEATHER}
            value={mask.feather}
            onChange={(v) => store.apply('Contour du masque', (p) => upsertMask(p, { ...mask, feather: v }), { coalesce: `mask:${mask.id}:feather` })}
          />
        </Row>
      ) : null}
    </Section>
  )
}

/** Progression : l'effet passe de plein à nul selon un dégradé, placé avec l'outil G. */
function FadeSection({ layerId, fade }: { layerId: string; fade: LayerFade | null | undefined }) {
  const { store, session } = useServices()
  const time = useFrameTime()
  const resolved = resolveFade(fade, time)
  const kind = fade?.kind ?? 'none'
  const setKind = (v: string) => {
    if (v === kind) return
    store.apply('Progression', (p) =>
      setFade(p, layerId, v === 'none' ? null : fade ? { ...fade, kind: v as LayerFade['kind'] } : createFade(v as LayerFade['kind'])),
    )
    if (v !== 'none') session.update({ activeToolId: 'fade-gradient' })
  }
  return (
    <Section title="Progression" defaultOpen={!!fade}>
      <Row
        label="Dégradé"
        trailing={
          fade && resolved ? (
            // Anime les deux points ensemble (image-clé au temps courant).
            <KeyframeButton
              slot={fade.start as never}
              time={time}
              value={resolved.start}
              onSlot={(start) => {
                const keyed = isAnimated(start) && !!keyframeAt(start, time)
                const end = keyed ? setKeyframe(fade.end as never, time, resolved.end) : removeKeyframe(fade.end as never, time)
                store.apply('Image-clé progression', (p) => setFade(p, layerId, { ...fade, start: start as never, end: end as never }))
              }}
            />
          ) : null
        }
      >
        <Choice
          value={kind}
          options={[
            { value: 'none', label: 'Aucun' },
            { value: 'linear', label: 'Linéaire' },
            { value: 'radial', label: 'Radial' },
          ]}
          onChange={setKind}
        />
      </Row>
      {fade ? (
        <Row label="Inverser">
          <Toggle value={fade.invert} onChange={(v) => store.apply('Inverser la progression', (p) => setFade(p, layerId, { ...fade, invert: v }))} />
        </Row>
      ) : null}
    </Section>
  )
}

/** Familles de modes, comme dans Photoshop (séparateurs dans le menu). */
const BLEND_GROUP: Record<BlendMode, string> = {
  normal: 'a',
  darken: 'b',
  multiply: 'b',
  'color-burn': 'b',
  lighten: 'c',
  screen: 'c',
  'color-dodge': 'c',
  overlay: 'd',
  'soft-light': 'd',
  'hard-light': 'd',
  difference: 'e',
  exclusion: 'e',
  hue: 'f',
  saturation: 'f',
  color: 'f',
  luminosity: 'f',
}

/**
 * Mode de fusion avec aperçu au survol : le mode survolé est appliqué dans une
 * transaction (hors historique) ; un clic le garde (une seule annulation),
 * Échap ou sortir du menu revient au mode d'origine.
 */
function BlendField({ layerId, blend }: { layerId: string; blend: BlendMode }) {
  const { store } = useServices()
  // `previewing` (ref) pilote la transaction ; `original` (état) sert à l'affichage.
  const previewing = useRef<BlendMode | null>(null)
  const [original, setOriginal] = useState<BlendMode | null>(null)
  const preview = (v: string | null) => {
    if (v === null) {
      if (previewing.current !== null) store.cancel()
      previewing.current = null
      setOriginal(null)
      return
    }
    if (previewing.current === null) {
      previewing.current = blend
      setOriginal(blend)
      store.begin('Mode de fusion')
    }
    store.apply('Mode de fusion', (p) => setBlend(p, layerId, v as BlendMode))
  }
  const change = (v: string) => {
    const before = previewing.current ?? blend
    if (previewing.current !== null) store.cancel()
    previewing.current = null
    setOriginal(null)
    if (v !== before) store.apply('Mode de fusion', (p) => setBlend(p, layerId, v as BlendMode))
  }
  // Si le calque change pendant un aperçu, on n'abandonne pas une transaction ouverte.
  useEffect(
    () => () => {
      if (previewing.current !== null) store.cancel()
    },
    [store],
  )
  return (
    <Dropdown
      value={original ?? blend}
      options={BLEND_MODES.map((m) => ({ value: m, label: BLEND_LABELS[m], group: BLEND_GROUP[m] }))}
      onChange={change}
      onPreview={preview}
    />
  )
}

export function LayerProperties({ layer }: { layer: Layer }) {
  const { store, effects, renderer, actions } = useServices()
  const project = useProject((p) => p)
  const time = useFrameTime()
  useRendererTick()
  const def = layer.kind === 'effect' ? effects.get(layer.effectId) : undefined
  const error = renderer.layerErrors().get(layer.id)
  const opacity = Number(valueAt(layer.opacity, time))
  const kind =
    layer.kind === 'group' ? (layer.maskId ? 'Région' : 'Groupe') : layer.kind === 'media' ? mediaKindLabel(layer) : (def?.name ?? layer.effectId)

  return (
    <div className="inspector">
      <InspectorHead
        name={layer.name}
        kind={kind}
        onRename={(name) => store.apply('Renommer', (p) => setLayerProps(p, layer.id, { name }))}
        trailing={
          layer.kind === 'media' ? (
            <button className="icon-btn tiny" title={`Remplacer le média\n${layer.media.path}`} onClick={() => void actions.replaceMedia(layer.id)}>
              <Icon name="swap" size={14} />
            </button>
          ) : layer.kind === 'effect' && def ? (
            <PresetButton layer={layer} />
          ) : null
        }
      />
      {error ? <pre className="error-box">{error}</pre> : null}
      {layer.kind === 'effect' && !def ? <pre className="error-box">Effet introuvable : {layer.effectId}</pre> : null}

      {layer.kind === 'effect' && def ? (
        <ParamPanel
          schema={def.params}
          slots={layer.params}
          time={time}
          project={project}
          onChange={(k, v) => store.apply(`${def.params[k].label}`, (p) => setParam(p, layer.id, k, v, time), { coalesce: `param:${layer.id}:${k}` })}
          onSlot={(k, slot) => store.apply(`Image-clé ${def.params[k].label}`, (p) => setParamSlot(p, layer.id, k, slot))}
        />
      ) : null}

      {layer.kind === 'media' ? <MediaSections layer={layer} /> : null}

      {layer.kind === 'group' && !layer.maskId ? (
        <Section title="Groupe">
          <Row label="Isoler">
            <Toggle
              value={layer.isolate === true}
              onChange={(v) => store.apply(v ? 'Isoler le groupe' : 'Ne plus isoler le groupe', (p) => setGroupIsolate(p, layer.id, v))}
            />
          </Row>
          <p className="group-hint">{layer.isolate ? 'Les effets du groupe ne touchent que son contenu.' : 'Les effets du groupe touchent aussi ce qui est en dessous.'}</p>
        </Section>
      ) : null}

      {layer.kind === 'effect' && def?.analysis ? (
        <AnalysisSection layerId={layer.id} analysis={def.analysis} value={valueAt(layer.params[def.analysis.param], time)} />
      ) : null}

      <Section title="Fusion">
        <Row label="Mode" onReset={() => store.apply('Mode de fusion', (p) => setBlend(p, layer.id, 'normal'))}>
          <BlendField layerId={layer.id} blend={layer.blend} />
        </Row>
        <Row
          label={OPACITY.label}
          onReset={() => store.apply('Opacité', (p) => setOpacity(p, layer.id, 1, time))}
          trailing={
            <KeyframeButton
              slot={layer.opacity}
              time={time}
              value={opacity}
              onSlot={(slot) => store.apply('Image-clé opacité', (p) => setOpacitySlot(p, layer.id, slot as never))}
            />
          }
        >
          <Scrub schema={OPACITY} value={opacity} onChange={(v) => store.apply('Opacité', (p) => setOpacity(p, layer.id, v, time), { coalesce: `opacity:${layer.id}` })} />
        </Row>
      </Section>

      <FadeSection layerId={layer.id} fade={layer.fade} />
      <MaskSection layerId={layer.id} maskId={layer.maskId} invert={layer.maskInvert} />
      {layer.kind === 'media' ? <MediaInfoList layer={layer} /> : null}
    </div>
  )
}
