// Déformation : l'image ondule sous un champ de bruit lisse à grandes bosses,
// qui évolue dans le temps (façon « Turbulent Displace » d'After Effects).
// Animer l'intensité de 0 à sa valeur fait « fondre » une photo ; la vitesse
// fait respirer une vidéo. Une passe GPU, aucun trait à dessiner (à la
// différence de Fluidité).

import { defineEffect } from '../contract'
import frag from './warp.frag?raw'
import { MAX_DETAIL, warpUniforms } from './warp'

export default defineEffect({
  id: 'warp',
  name: 'Déformation',
  category: 'Déformation',
  description: 'Bosses et ondulations lentes sur toute l’image, animées dans le temps.',
  params: {
    style: {
      type: 'enum',
      label: 'Style',
      default: 'turbulent',
      options: [
        { value: 'turbulent', label: 'Turbulent' },
        { value: 'bulge', label: 'Bombé' },
        { value: 'flow', label: 'Fluide' },
      ],
    },
    amount: { type: 'number', label: 'Intensité', unit: '%', default: 3, min: 0, max: 25, step: 0.05, animatable: true, help: 'Déplacement maximal, en % du grand côté' },
    size: { type: 'number', label: 'Taille', unit: '%', default: 40, min: 3, max: 200, step: 0.5, scale: 'log', animatable: true, help: 'Taille d’une bosse, en % du grand côté' },
    detail: { type: 'int', label: 'Détail', default: 2, min: 1, max: MAX_DETAIL, step: 1 },
    horizontal: { type: 'number', label: 'Horizontal', unit: '%', default: 100, min: 0, max: 100, step: 1, animatable: true },
    vertical: { type: 'number', label: 'Vertical', unit: '%', default: 100, min: 0, max: 100, step: 1, animatable: true },
    pin: { type: 'bool', label: 'Bords fixes', default: true },
    seed: { type: 'int', label: 'Graine', default: 1, min: 0, max: 9999, step: 1 },

    speed: { type: 'number', label: 'Vitesse', unit: '×', group: 'Mouvement', default: 0.3, min: 0, max: 5, step: 0.01 },
    evolution: { type: 'number', label: 'Évolution', group: 'Mouvement', default: 0, min: -100, max: 100, step: 0.01, animatable: true },
  },
  passes: [{ frag, uniforms: warpUniforms }],
})
