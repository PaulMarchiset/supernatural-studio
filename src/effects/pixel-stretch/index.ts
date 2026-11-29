// Étirement de pixels (pixel stretch) : la rangée de pixels d'une ligne est
// étirée jusqu'au bord, d'un côté ou des deux. La ligne se place et se tourne
// avec l'outil « Ligne d'étirement » (src/tools/stretch-line).

import { defineEffect } from '../contract'
import frag from './pixel-stretch.frag?raw'

export default defineEffect({
  id: 'pixel-stretch',
  name: 'Étirement',
  category: 'Déformation',
  description: "Étire la rangée de pixels d'une ligne jusqu'au bord de l'image.",
  params: {
    origin: { type: 'point', label: 'Ligne', default: [0.5, 0.5], animatable: true, help: 'Un point de la ligne (outil Ligne)' },
    angle: { type: 'number', label: 'Angle', unit: '°', default: 0, min: -180, max: 180, step: 0.5, animatable: true },
    direction: {
      type: 'enum',
      label: 'Sens',
      default: 'down',
      options: [
        { value: 'down', label: 'Vers le bas' },
        { value: 'up', label: 'Vers le haut' },
        { value: 'both', label: 'Les deux' },
      ],
    },
    reach: { type: 'number', label: 'Longueur', unit: '%', default: 100, min: 0, max: 100, step: 0.1, animatable: true },
    thickness: { type: 'number', label: 'Épaisseur', unit: 'px', default: 1, min: 1, max: 64, step: 1, scale: 'log', help: 'Bande de pixels moyennée sur la ligne' },
    fade: {
      type: 'number',
      label: 'Fondu',
      default: 0,
      min: -1,
      max: 1,
      step: 0.01,
      animatable: true,
      help: "Positif : l'image revient vers le bout. Négatif : l'étirement apparaît vers le bout.",
    },
    wave: { type: 'number', label: 'Ondulation', unit: 'px', group: 'Ondulation', default: 0, min: 0, max: 400, step: 0.5, animatable: true },
    waveLength: { type: 'number', label: "Longueur d'onde", unit: 'px', group: 'Ondulation', default: 200, min: 4, max: 4000, step: 1, scale: 'log' },
    waveSpeed: { type: 'number', label: 'Vitesse', unit: '/s', group: 'Ondulation', default: 0, min: -10, max: 10, step: 0.05, animatable: true },
  },
  passes: [{ frag }],
})
