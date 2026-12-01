// Anneaux (ex-« Rotation d'anneaux ») : autour de chaque centre, un disque (cercle, carré,
// polygone, étoile, glyphe ou SVG) découpé en anneaux qui tournent chacun à
// leur vitesse, glissant les uns contre les autres. Les systèmes s'empilent
// (le dernier centre par-dessus) : un petit système peut tourner dans un grand.
// Centres et réglages par centre : outil « shape-centres ».
// Départ : tous ensemble ou anneau par anneau (du centre, du bord, au hasard),
// séparés de « Délai ». Boucle : chaque anneau fait un nombre entier de tours
// sur la durée de la boucle (celle du projet par défaut) ; l'image de fin
// retombe sur celle du début ; « Tours » règle alors la vitesse.
// Décentrage : les anneaux restent emboîtés mais leurs centres glissent vers
// le centre (effet tunnel, croissants). Morceaux : chaque anneau cassé en arcs
// décalés. Ombre avec une portée : d'un seul côté, dans sa direction.

import { defineEffect } from '../contract'
import { SDF_DOMAIN } from './geometry'
import frag from './shape-rotate.frag?raw'
import { buildShapeTexture, shapeDepth, shapeTextureKey } from './shape-texture'
import { loopLength, MAX_SYSTEMS, systemCount, systemUniforms } from './systems'

const HEART = 'M12 21C12 21 2.5 15 2.5 8.5 2.5 5.4 4.9 3 8 3c1.7 0 3.1.8 4 2.1C12.9 3.8 14.3 3 16 3c3.1 0 5.5 2.4 5.5 5.5C21.5 15 12 21 12 21z'

export default defineEffect({
  id: 'shape-rotate',
  name: 'Anneaux',
  category: 'Mouvement',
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
    police: { type: 'text', label: 'Police', default: 'Arial Black', font: true, animatable: true, visibleIf: { param: 'forme', equals: 'glyphe' } },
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
        { value: 'courbe', label: 'Courbe' },
      ],
    },
    // Aléatoires : chaque anneau entre (100 − écart) % et 100 % de la vitesse.
    ecart: {
      type: 'number',
      label: 'Écart',
      group: 'Anneaux',
      unit: '%',
      default: 70,
      min: 0,
      max: 100,
      step: 1,
      animatable: true,
      visibleIf: { param: 'mouvement', equals: 'aleatoire' },
    },
    // Courbe : vitesse de chaque anneau, du centre (gauche) au bord (droite) ;
    // en haut = pleine vitesse, au milieu = immobile, en bas = sens inverse.
    courbeVitesse: {
      type: 'curve',
      label: 'Profil',
      group: 'Anneaux',
      default: [
        [0, 0],
        [1, 1],
      ],
      help: 'Centre → bord. Haut : vitesse, milieu : immobile, bas : sens inverse',
      visibleIf: { param: 'mouvement', equals: 'courbe' },
    },
    vitesse: {
      type: 'number',
      label: 'Vitesse',
      group: 'Anneaux',
      unit: '°/s',
      default: 30,
      min: -720,
      max: 720,
      step: 0.5,
      animatable: true,
      visibleIf: { param: 'boucle', equals: false },
    },
    graine: { type: 'int', label: 'Graine', group: 'Anneaux', default: 1, min: 0, max: 999, visibleIf: { param: 'mouvement', equals: 'aleatoire' } },
    depart: {
      type: 'enum',
      label: 'Départ',
      group: 'Anneaux',
      default: 'ensemble',
      options: [
        { value: 'ensemble', label: 'Ensemble' },
        { value: 'centre', label: 'Du centre' },
        { value: 'bord', label: 'Du bord' },
        { value: 'hasard', label: 'Au hasard' },
      ],
    },
    delai: {
      type: 'number',
      label: 'Délai',
      group: 'Anneaux',
      unit: 's',
      default: 0.2,
      min: 0,
      max: 10,
      step: 0.01,
      visibleIf: { param: 'depart', equals: ['centre', 'bord', 'hasard'] },
    },
    boucle: { type: 'bool', label: 'Boucle', group: 'Anneaux', default: false },
    dureeBoucle: {
      type: 'number',
      label: 'Durée de boucle',
      group: 'Anneaux',
      unit: 's',
      default: 0,
      min: 0,
      max: 600,
      step: 0.1,
      visibleIf: { param: 'boucle', equals: true },
    },
    // En boucle : tours de l'anneau de référence par boucle (entiers : la boucle se referme).
    tours: { type: 'int', label: 'Tours', group: 'Anneaux', default: 1, min: -24, max: 24, visibleIf: { param: 'boucle', equals: true } },
    temps: { type: 'number', label: 'Temps', group: 'Anneaux', unit: 's', default: 0, min: -60, max: 60, step: 0.01, animatable: true },
    lecture: { type: 'bool', label: 'Suivre la lecture', group: 'Anneaux', default: true },

    decentrage: { type: 'number', label: 'Décentrage', group: 'Tunnel', default: 0, min: 0, max: 0.95, step: 0.01, animatable: true },
    decentrageAngle: { type: 'number', label: 'Direction', group: 'Tunnel', unit: '°', default: 135, min: -180, max: 180, step: 0.1, animatable: true },
    morceaux: { type: 'int', label: 'Morceaux', group: 'Tunnel', default: 1, min: 1, max: 32 },
    desordre: { type: 'number', label: 'Désordre', group: 'Tunnel', unit: '°', default: 12, min: 0, max: 180, step: 0.1, animatable: true },

    ombre: { type: 'number', label: 'Ombre', group: 'Relief', default: 0.35, min: 0, max: 1, step: 0.01, animatable: true },
    ombreLargeur: { type: 'number', label: 'Largeur', group: 'Relief', unit: 'px', default: 24, min: 1, max: 400, step: 0.5, scale: 'log', animatable: true },
    portee: { type: 'number', label: 'Portée', group: 'Relief', unit: 'px', default: 0, min: 0, max: 1000, step: 0.5, animatable: true },
    lumiere: { type: 'number', label: 'Direction', group: 'Relief', unit: '°', default: -45, min: -180, max: 180, step: 0.1, animatable: true },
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
      uniforms: (p, ctx) => ({
        ...systemUniforms(p, ctx.iteration),
        u_sdfDomain: SDF_DOMAIN,
        u_sdfDepth: shapeDepth(p),
        u_loop: loopLength(p, ctx.duration),
      }),
    },
  ],
})
