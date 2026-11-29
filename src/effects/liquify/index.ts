// Fluidité (liquify). Donnée source : les traits du pinceau (paramètre json
// `strokes`, écrit par l'outil liquify-brush). Le champ de déplacement est
// reconstruit en JS à partir des traits (grille ≤ 1024 px sur le côté long),
// mis en cache par hachage des traits + taille d'image + progression, puis
// appliqué par une passe GPU (échantillonnage bilinéaire de l'entrée décalée).
//
// Anciens projets : les paramètres cachés imageW / imageH ne sont plus lus (la
// taille vient du contexte du moteur ; c'est la même image source).

import { defineEffect, type ResolvedParams, type TextureContext, type TextureData } from '../contract'
import { DEFAULT_MAX_SIDE, buildFieldSteps, fieldToRgba, hashString, prefixHashes, runSliced, type Field } from './field'
import frag from './liquify.frag?raw'
import { parseStrokes } from './strokes'

/** Hachage des traits, mémorisé par identité du tableau (stable entre deux rendus). */
const keyCache = new WeakMap<object, string>()
function strokesKey(value: unknown): string {
  if (!Array.isArray(value)) return 'none'
  let k = keyCache.get(value)
  if (!k) {
    const strokes = parseStrokes(value)
    k = `${strokes.length}:${hashString(prefixHashes(strokes).at(-1)!)}`
    keyCache.set(value, k)
  }
  return k
}

const progressOf = (p: ResolvedParams) => Math.min(1, Math.max(0, Number(p.progress ?? 1)))

const toData = (f: Field): TextureData => ({
  width: f.width,
  height: f.height,
  format: 'rgba16f',
  data: fieldToRgba(f),
  filter: 'linear',
  wrap: 'clamp',
})

/** Un seul calcul à froid à la fois : les suivants profitent des caches du premier. */
let running = 0
let queue: Promise<unknown> = Promise.resolve()

export default defineEffect({
  id: 'liquify',
  name: 'Fluidité',
  category: 'Déformation',
  description: 'Pousser, tourner, contracter, dilater au pinceau ; traits rejoués par la progression.',
  params: {
    progress: { type: 'number', label: 'Progression', default: 1, min: 0, max: 1, step: 0.001, animatable: true },
    intensity: { type: 'number', label: 'Intensité', default: 1, min: 0, max: 2, step: 0.01, animatable: true },
    showFrozen: { type: 'bool', label: 'Montrer le gel', default: true },
    strokes: { type: 'json', label: 'Traits', default: [], hidden: true },
  },
  textures: {
    field: {
      key: (p, ctx: TextureContext) => `${ctx.imageWidth}x${ctx.imageHeight}|${strokesKey(p.strokes)}|${progressOf(p).toFixed(5)}`,
      build: (p, ctx: TextureContext) => {
        const w = ctx.imageWidth
        const h = ctx.imageHeight
        const strokes = parseStrokes(p.strokes)
        if (!w || !h || strokes.length === 0) {
          return { width: 1, height: 1, format: 'rgba16f', data: new Float32Array(4), filter: 'nearest' }
        }
        const steps = () => buildFieldSteps(strokes, { imageWidth: w, imageHeight: h, progress: progressOf(p), maxSide: DEFAULT_MAX_SIDE })
        // Tracé, lecture : incrémental et synchrone. Gros calcul à froid (ouverture) : par
        // tranches, l'aperçu garde la texture précédente en attendant.
        let job: Promise<Field>
        if (running === 0) {
          const r = runSliced(steps())
          if (!(r instanceof Promise)) return toData(r)
          job = r
        } else job = queue.then(() => runSliced(steps(), 0))
        running++
        const promise = job.then(toData).finally(() => running--)
        queue = promise.catch(() => undefined)
        return promise
      },
    },
  },
  passes: [
    {
      frag,
      inputs: { u_field: 'texture:field' },
      // Les hachures du gel ne servent qu'à l'aperçu.
      uniforms: (p, ctx) => ({ u_showFrozen: p.showFrozen === true && !ctx.exporting }),
    },
  ],
})
