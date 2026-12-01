// Caméra : déplacer (travelling), agrandir et tourner tout ce qui est en
// dessous. Animez Position / Zoom avec des images-clés (◆, F9 pour adoucir),
// ou donnez une « Vitesse » pour un zoom continu. Bords « Étirer » : au-delà
// de l'image, la caméra continue dans sa dernière rangée de pixels (posée
// au-dessus d'un Étirement, elle file dans les traînées). Le flou ajoute une
// traînée radiale, comme un zoom d'objectif pendant la pose.
// Identifiant « zoom » conservé (nom d'origine) : les projets restent lisibles.

import { defineEffect } from '../contract'
import frag from './zoom.frag?raw'
import { zoomUniforms } from './zoom'

export default defineEffect({
  id: 'zoom',
  name: 'Caméra',
  category: 'Mouvement',
  description: 'Travelling, zoom et rotation animés sur tout ce qui est en dessous, avec flou de vitesse.',
  params: {
    x: { type: 'number', label: 'Position X', unit: '%', default: 0, min: -500, max: 500, step: 0.1, animatable: true, help: 'Déplacement de la caméra, en % de la largeur' },
    y: { type: 'number', label: 'Position Y', unit: '%', default: 0, min: -500, max: 500, step: 0.1, animatable: true, help: 'Déplacement de la caméra, en % de la hauteur' },
    zoom: { type: 'number', label: 'Zoom', unit: '%', default: 100, min: 10, max: 2000, step: 0.1, scale: 'log', animatable: true },
    centre: { type: 'point', label: 'Centre', default: [0.5, 0.5], animatable: true },
    rotation: { type: 'number', label: 'Rotation', unit: '°', default: 0, min: -720, max: 720, step: 0.1, animatable: true },
    flou: { type: 'number', label: 'Flou', unit: '%', default: 0, min: 0, max: 100, step: 0.1, animatable: true, help: 'Traînée vers le centre, en % de la distance' },
    bord: {
      type: 'enum',
      label: 'Bords',
      default: 'etirer',
      options: [
        { value: 'etirer', label: 'Étirer' },
        { value: 'miroir', label: 'Miroir' },
        { value: 'repeter', label: 'Répéter' },
        { value: 'vide', label: 'Vide' },
      ],
    },

    vitesse: { type: 'number', label: 'Vitesse', group: 'Continu', unit: '%/s', default: 0, min: -90, max: 500, step: 0.1, help: 'Zoom continu : agrandissement par seconde' },
    temps: { type: 'number', label: 'Décalage', group: 'Continu', unit: 's', default: 0, min: -60, max: 60, step: 0.01, animatable: true },
    lecture: { type: 'bool', label: 'Suivre la lecture', group: 'Continu', default: true },
  },
  passes: [{ frag, uniforms: zoomUniforms }],
})
