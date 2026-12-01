// Texte : titres, légendes, signature ou crédits posés sur l'image, dans une
// police installée sur l'ordinateur (champ Police avec recherche). Position,
// taille, rotation et couleur s'animent ; l'opacité et la fusion sont celles
// du calque.

import { defineEffect } from '../contract'
import frag from './text.frag?raw'
import { buildTextTexture, textKey, textUniforms } from './texture'

export default defineEffect({
  id: 'text',
  name: 'Texte',
  category: 'Typographie',
  description: 'Titre, légende ou crédits dans une police installée, animables.',
  params: {
    texte: { type: 'text', label: 'Texte', default: 'Supernatural', multiline: true, animatable: true },
    police: { type: 'text', label: 'Police', default: 'Inter Tight Variable', font: true },
    graisse: {
      type: 'enum',
      label: 'Graisse',
      default: '600',
      options: [
        { value: '300', label: 'Light' },
        { value: '400', label: 'Regular' },
        { value: '500', label: 'Medium' },
        { value: '600', label: 'SemiBold' },
        { value: '700', label: 'Bold' },
        { value: '900', label: 'Black' },
      ],
    },
    italique: { type: 'bool', label: 'Italique', default: false },
    taille: { type: 'number', label: 'Taille', unit: '%', default: 8, min: 0.5, max: 60, step: 0.1, scale: 'log', animatable: true, help: '% de la hauteur de l’image' },
    couleur: { type: 'color', label: 'Couleur', default: '#ffffff', animatable: true },
    position: { type: 'point', label: 'Position', default: [0.5, 0.5], animatable: true },
    alignement: {
      type: 'enum',
      label: 'Alignement',
      default: 'centre',
      options: [
        { value: 'gauche', label: 'Gauche' },
        { value: 'centre', label: 'Centre' },
        { value: 'droite', label: 'Droite' },
      ],
    },
    rotation: { type: 'number', label: 'Rotation', unit: '°', default: 0, min: -180, max: 180, step: 0.1, animatable: true },
    interligne: { type: 'number', label: 'Interligne', group: 'Mise en forme', default: 1.15, min: 0.6, max: 3, step: 0.01 },
    espacement: { type: 'number', label: 'Espacement', group: 'Mise en forme', unit: 'em', default: 0, min: -0.2, max: 1, step: 0.005 },
    ombre: { type: 'number', label: 'Ombre', group: 'Mise en forme', default: 0, min: 0, max: 1, step: 0.01, animatable: true },
  },
  textures: {
    glyphs: { key: textKey, build: buildTextTexture },
  },
  passes: [{ frag, inputs: { u_glyphs: 'texture:glyphs' }, uniforms: textUniforms }],
})
