// Rêve : l'image comme dans un souvenir. Diffusion lumineuse (Orton), halo
// chaud autour des lumières, noirs voilés et couleurs pastel. À combiner avec
// l'effet Texture (grain, toile) pour le rendu « tirage » complet.

import { gaussianPyramidPasses } from '../../shaderlib/pyramid'
import { defineEffect, type PassContext, type ResolvedParams } from '../contract'
import frag from './dream.frag?raw'

const needsBlur = (p: ResolvedParams) => (p.douceur as number) > 0 || (p.brume as number) > 0 || (p.halo as number) > 0

export default defineEffect({
  id: 'dream',
  name: 'Rêve',
  category: 'Couleur',
  description: 'Diffusion lumineuse, halo chaud des lumières, noirs voilés et couleurs pastel.',
  params: {
    rayon: {
      type: 'number',
      label: 'Rayon',
      unit: 'px',
      group: 'Diffusion',
      default: 40,
      min: 1,
      max: 1000,
      step: 0.5,
      scale: 'log',
      animatable: true,
    },
    douceur: { type: 'number', label: 'Douceur', group: 'Diffusion', default: 0.45, min: 0, max: 2, step: 0.01, animatable: true },
    brume: { type: 'number', label: 'Brume', group: 'Diffusion', default: 0.15, min: 0, max: 1, step: 0.01, animatable: true },
    halo: { type: 'number', label: 'Halo', group: 'Halo', default: 0.8, min: 0, max: 4, step: 0.01, animatable: true },
    seuil: {
      type: 'number',
      label: 'Seuil',
      group: 'Halo',
      default: 0.5,
      min: 0.02,
      max: 4,
      step: 0.01,
      scale: 'log',
      animatable: true,
      help: 'Luminance à partir de laquelle les lumières rayonnent',
    },
    couleurHalo: { type: 'color', label: 'Teinte', group: 'Halo', default: '#ff9466', animatable: true },
    contraste: { type: 'number', label: 'Contraste', group: 'Couleur', default: 0.85, min: 0.3, max: 1.5, step: 0.01, animatable: true },
    saturation: { type: 'number', label: 'Saturation', group: 'Couleur', default: 0.85, min: 0, max: 2, step: 0.01, animatable: true },
    virage: { type: 'number', label: 'Virage', group: 'Couleur', default: 0.6, min: 0, max: 2, step: 0.01, animatable: true },
    ombres: { type: 'color', label: 'Ombres', group: 'Couleur', default: '#5c6bc0', animatable: true },
    lumieres: { type: 'color', label: 'Lumières', group: 'Couleur', default: '#ffb59a', animatable: true },
    voile: { type: 'number', label: 'Voile', group: 'Couleur', default: 0.08, min: 0, max: 0.6, step: 0.005, animatable: true },
    couleurVoile: { type: 'color', label: 'Teinte voile', group: 'Couleur', default: '#4a3f6b', animatable: true },
  },
  passes: [
    ...gaussianPyramidPasses<ResolvedParams, PassContext>((p, ctx) => (p.rayon as number) * ctx.pxScale, needsBlur),
    { frag },
  ],
})
