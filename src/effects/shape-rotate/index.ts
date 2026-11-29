// Rotation d'anneaux : autour de chaque centre, un disque (cercle, carré,
// polygone, étoile, glyphe ou SVG) découpé en anneaux qui tournent chacun à
// leur vitesse, glissant les uns contre les autres. Les systèmes s'empilent
// (le dernier centre par-dessus) : un petit système peut tourner dans un grand.
// Centres et réglages par centre : outil « shape-centres ».

import { defineEffect } from '../contract'
import { SDF_DOMAIN } from './geometry'
import frag from './shape-rotate.frag?raw'
import { buildShapeTexture, shapeDepth, shapeTextureKey } from './shape-texture'
import { MAX_SYSTEMS, systemCount, systemUniforms } from './systems'

const HEART = 'M12 21C12 21 2.5 15 2.5 8.5 2.5 5.4 4.9 3 8 3c1.7 0 3.1.8 4 2.1C12.9 3.8 14.3 3 16 3c3.1 0 5.5 2.4 5.5 5.5C21.5 15 12 21 12 21z'

export default defineEffect({
  id: 'shape-rotate',
  name: 'Rotation d’anneaux',
  category: 'Déformation',
  description: 'Disques découpés en anneaux qui tournent chacun à leur vitesse ; plusieurs disques s’empilent.',
  params: {
    forme: {
      type: 'enum',
      label: 'Forme',
      animatable: true,
      default: 'cercle',
      options: [
        { value: 'cercle', label: 'Cercle' },
        { value: 'carre', label: 'Carré' },
        { value: 'polygone', label: 'Polygone' },
        { value: 'etoile', label: 'Étoile' },
        { value: 'glyphe', label: 'Glyphe' },
        { value: 'svg', label: 'SVG' },
      ],
    },
    sommets: { type: 'int', label: 'Sommets', default: 6, min: 3, max: 24, visibleIf: { param: 'forme', equals: ['polygone', 'etoile'] } },
    creux: {
      type: 'number',
      label: 'Creux',
      default: 0.5,
      min: 0.05,
      max: 0.95,
      step: 0.01,
      animatable: true,
      visibleIf: { param: 'forme', equals: 'etoile' },
    },
    // Animables (◆) : chaque image-clé peut changer de lettre ou de police.
    texte: { type: 'text', label: 'Texte', default: 'A', animatable: true, visibleIf: { param: 'forme', equals: 'glyphe' } },
    police: { type: 'text', label: 'Police', default: 'Arial Black', animatable: true, visibleIf: { param: 'forme', equals: 'glyphe' } },
    chemin: { type: 'text', label: 'Chemin', multiline: true, default: HEART, visibleIf: { param: 'forme', equals: 'svg' } },
    profil: {
      type: 'enum',
      label: 'Profil',
      default: 'homothetie',
      options: [
        { value: 'homothetie', label: 'Homothétie' },
        { value: 'distance', label: 'Distance' },
      ],
      visibleIf: { param: 'forme', equals: ['carre', 'polygone', 'etoile'] },
    },
    formeAngle: { type: 'number', label: 'Rotation', unit: '°', default: 0, min: -180, max: 180, step: 0.1, animatable: true },

    rayon: { type: 'number', label: 'Rayon', group: 'Anneaux', unit: 'px', default: 600, min: 8, max: 8000, step: 1, scale: 'log', animatable: true },
    anneaux: { type: 'int', label: 'Anneaux', group: 'Anneaux', default: 6, min: 1, max: 48 },
    angle: { type: 'number', label: 'Angle', group: 'Anneaux', unit: '°', default: 0, min: -360, max: 360, step: 0.1, animatable: true },
    pas: { type: 'number', label: 'Déphasage', group: 'Anneaux', unit: '°', default: 25, min: -180, max: 180, step: 0.1, animatable: true },
    mouvement: {
      type: 'enum',
      label: 'Vitesses',
      group: 'Anneaux',
      default: 'aleatoire',
      options: [
        { value: 'aleatoire', label: 'Aléatoires' },
        { value: 'alterne', label: 'Alternées' },
        { value: 'degrade', label: 'Dégradé' },
      ],
    },
    vitesse: { type: 'number', label: 'Vitesse', group: 'Anneaux', unit: '°/s', default: 30, min: -720, max: 720, step: 0.5, animatable: true },
    graine: { type: 'int', label: 'Graine', group: 'Anneaux', default: 1, min: 0, max: 999, visibleIf: { param: 'mouvement', equals: 'aleatoire' } },
    temps: { type: 'number', label: 'Temps', group: 'Anneaux', unit: 's', default: 0, min: -60, max: 60, step: 0.01, animatable: true },
    lecture: { type: 'bool', label: 'Suivre la lecture', group: 'Anneaux', default: true },

    ombre: { type: 'number', label: 'Ombre', group: 'Relief', default: 0.35, min: 0, max: 1, step: 0.01, animatable: true },
    ombreLargeur: { type: 'number', label: 'Largeur', group: 'Relief', unit: 'px', default: 24, min: 1, max: 400, step: 0.5, scale: 'log', animatable: true },
    bord: {
      type: 'enum',
      label: 'Bords',
      group: 'Relief',
      default: 'miroir',
      options: [
        { value: 'etirer', label: 'Étirer' },
        { value: 'miroir', label: 'Miroir' },
        { value: 'vide', label: 'Vide' },
      ],
    },

    points: { type: 'points', label: 'Centres', group: 'Centres', default: [[0.5, 0.5]], maxItems: MAX_SYSTEMS, animatable: true },
    systemes: { type: 'json', label: 'Réglages par centre', default: [] },
  },
  textures: {
    sdf: { key: shapeTextureKey, build: buildShapeTexture },
  },
  passes: [
    {
      frag,
      inputs: { u_shapeSdf: 'texture:sdf' },
      // Un système par itération ; chacun lit le résultat des précédents (u_previous).
      repeat: (p) => systemCount(p),
      uniforms: (p, ctx) => ({ ...systemUniforms(p, ctx.iteration), u_sdfDomain: SDF_DOMAIN, u_sdfDepth: shapeDepth(p) }),
    },
  ],
})
