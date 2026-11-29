// Ondulation : vaguelettes à la surface de l'eau, avec reflet optionnel.
// Champ de déplacement procédural anisotrope (bandes longues le long de la
// direction, fines en travers), bruit fBm et/ou somme de sinusoïdes, agitation
// qui croît sous l'horizon, mouvement dans le temps. Une passe GPU.

import { defineEffect } from '../contract'
import frag from './ripple.frag?raw'
import { rippleUniforms } from './ripple'

const NOISE = { param: 'mode', equals: ['noise', 'both'] }
const REFLECT = { param: 'reflect', equals: true }

export default defineEffect({
  id: 'ripple',
  name: 'Ondulation',
  category: 'Déformation',
  description: "Vaguelettes et reflet dans l'eau : bandes fines déplacées surtout horizontalement.",
  params: {
    mode: {
      type: 'enum',
      label: 'Motif',
      default: 'noise',
      options: [
        { value: 'noise', label: 'Bruit' },
        { value: 'waves', label: 'Vagues' },
        { value: 'both', label: 'Les deux' },
      ],
    },
    amount: { type: 'number', label: 'Amplitude', unit: 'px', default: 40, min: 0, max: 600, step: 0.5, animatable: true },
    scaleX: { type: 'number', label: 'Longueur', unit: 'px', default: 300, min: 2, max: 8000, step: 1, scale: 'log', animatable: true },
    scaleY: { type: 'number', label: 'Finesse', unit: 'px', default: 8, min: 0.5, max: 2000, step: 0.1, scale: 'log', animatable: true },
    angle: { type: 'number', label: 'Direction', unit: '°', default: 0, min: -180, max: 180, step: 0.5, animatable: true },
    cross: { type: 'number', label: 'Vertical', unit: '%', default: 15, min: 0, max: 100, step: 1, animatable: true },
    seed: { type: 'int', label: 'Graine', default: 1, min: 0, max: 9999, step: 1 },

    octaves: { type: 'int', label: 'Octaves', group: 'Bruit', default: 4, min: 1, max: 6, step: 1, visibleIf: NOISE },
    roughness: { type: 'number', label: 'Rugosité', group: 'Bruit', default: 0.55, min: 0, max: 1, step: 0.01, visibleIf: NOISE },
    turbulence: { type: 'number', label: 'Turbulence', group: 'Bruit', default: 0.35, min: 0, max: 2, step: 0.01, animatable: true },
    sharpness: { type: 'number', label: 'Netteté', group: 'Bruit', default: 0.25, min: 0, max: 1, step: 0.01, animatable: true },

    horizon: { type: 'number', label: 'Horizon', unit: '%', group: 'Horizon', default: 50, min: 0, max: 100, step: 0.1, animatable: true },
    growth: { type: 'number', label: 'Croissance', group: 'Horizon', default: 0.5, min: 0, max: 1, step: 0.01, animatable: true },
    perspective: { type: 'number', label: 'Perspective', group: 'Horizon', default: 0.5, min: 0, max: 1, step: 0.01, animatable: true },
    reflect: { type: 'bool', label: 'Reflet', group: 'Horizon', default: false },
    darken: { type: 'number', label: 'Assombrir', unit: '%', group: 'Horizon', default: 15, min: 0, max: 100, step: 1, animatable: true, visibleIf: REFLECT },
    tint: { type: 'color', label: 'Teinte', group: 'Horizon', default: '#ffffff', animatable: true, visibleIf: REFLECT },

    speed: { type: 'number', label: 'Vitesse', unit: '×', group: 'Mouvement', default: 1, min: -5, max: 5, step: 0.01 },
    flow: { type: 'number', label: 'Sens', unit: '°', group: 'Mouvement', default: 90, min: -180, max: 180, step: 1 },
    phase: { type: 'number', label: 'Phase', unit: 's', group: 'Mouvement', default: 0, min: -100, max: 100, step: 0.01, animatable: true },

    blur: { type: 'number', label: 'Flou', unit: 'px', group: 'Rendu', default: 2, min: 0, max: 200, step: 0.5, animatable: true },
    streaks: { type: 'number', label: 'Traînées', unit: 'px', group: 'Rendu', default: 0, min: 0, max: 200, step: 0.5, animatable: true },
    chroma: { type: 'number', label: 'Aberration', unit: '%', group: 'Rendu', default: 0, min: 0, max: 50, step: 0.5, animatable: true },
  },
  passes: [{ frag, uniforms: rippleUniforms }],
})
