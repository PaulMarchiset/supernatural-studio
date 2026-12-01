// Texture : grain argentique et relief de support (toile, papier), pour
// l'aspect « tirage » — à poser au-dessus de Rêve, par exemple.

import { defineEffect } from '../contract'
import { grainCell, reliefVisibility } from './texture'
import frag from './texture.frag?raw'

export default defineEffect({
  id: 'texture',
  name: 'Texture',
  category: 'Matière',
  description: 'Grain argentique et relief de toile ou de papier, éclairé en lumière rasante.',
  params: {
    grain: { type: 'number', label: 'Grain', group: 'Grain', default: 0.35, min: 0, max: 2, step: 0.01, animatable: true },
    tailleGrain: {
      type: 'number',
      label: 'Taille',
      unit: 'px',
      group: 'Grain',
      default: 1.5,
      min: 0.5,
      max: 12,
      step: 0.05,
      scale: 'log',
      animatable: true,
    },
    grainCouleur: { type: 'bool', label: 'Couleur', group: 'Grain', default: false },
    anime: { type: 'bool', label: 'Animé', group: 'Grain', default: false, help: 'Nouveau grain à chaque trame (vidéo)' },
    support: {
      type: 'enum',
      label: 'Support',
      group: 'Support',
      default: 'toile',
      options: [
        { value: 'toile', label: 'Toile' },
        { value: 'papier', label: 'Papier' },
        { value: 'aucun', label: 'Aucun' },
      ],
    },
    relief: {
      type: 'number',
      label: 'Relief',
      group: 'Support',
      default: 0.35,
      min: 0,
      max: 1.5,
      step: 0.01,
      animatable: true,
      visibleIf: { param: 'support', equals: ['toile', 'papier'] },
    },
    echelle: {
      type: 'number',
      label: 'Échelle',
      unit: 'px',
      group: 'Support',
      default: 5,
      min: 2,
      max: 200,
      step: 0.1,
      scale: 'log',
      animatable: true,
      visibleIf: { param: 'support', equals: ['toile', 'papier'] },
    },
    lumiere: {
      type: 'number',
      label: 'Lumière',
      unit: '°',
      group: 'Support',
      default: -135,
      min: -180,
      max: 180,
      step: 1,
      animatable: true,
      visibleIf: { param: 'support', equals: ['toile', 'papier'] },
    },
  },
  passes: [
    {
      frag,
      uniforms: (p, ctx) => {
        const g = grainCell(p.tailleGrain as number, ctx.pxScale)
        return {
          u_grainCell: g.cell,
          u_grainAmp: g.amplitude,
          u_motifPx: (p.echelle as number) * ctx.pxScale,
          u_reliefVis: reliefVisibility(p.echelle as number, ctx.pxScale),
        }
      },
    },
  ],
})
