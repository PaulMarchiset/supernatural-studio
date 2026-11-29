// Effet de référence : exposition / contraste / gamma / niveaux, en lumière linéaire.
// Sert d'exemple au contrat (voir CONTRIBUTING_EFFECTS.md).

import { defineEffect } from '../contract'
import frag from './levels.frag?raw'

export default defineEffect({
  id: 'levels',
  name: 'Niveaux',
  category: 'Couleur',
  description: 'Exposition, contraste autour du gris moyen, gamma et points noir / blanc.',
  params: {
    exposure: { type: 'number', label: 'Exposition', unit: 'IL', default: 0, min: -5, max: 5, step: 0.01, animatable: true },
    contrast: { type: 'number', label: 'Contraste', default: 1, min: 0, max: 3, step: 0.01, animatable: true },
    pivot: {
      type: 'number',
      label: 'Pivot',
      help: 'Gris autour duquel le contraste pivote (linéaire ; 0,18 = gris moyen).',
      default: 0.18,
      min: 0.01,
      max: 1,
      step: 0.01,
      scale: 'log',
    },
    gamma: { type: 'number', label: 'Gamma', default: 1, min: 0.1, max: 4, step: 0.01, scale: 'log', animatable: true },
    black: { type: 'number', label: 'Point noir', group: 'Niveaux', default: 0, min: 0, max: 0.5, step: 0.001 },
    white: { type: 'number', label: 'Point blanc', group: 'Niveaux', default: 1, min: 0.1, max: 4, step: 0.001, scale: 'log' },
    tint: { type: 'color', label: 'Filtre couleur', group: 'Niveaux', default: '#ffffff', animatable: true },
    channel: {
      type: 'enum',
      label: 'Canaux',
      group: 'Niveaux',
      default: 'rgb',
      options: [
        { value: 'rgb', label: 'RVB' },
        { value: 'luma', label: 'Luminance seule' },
      ],
    },
  },
  passes: [{ frag }],
})
