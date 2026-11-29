// Mosaïque (façon « Object Mosaic ») : l'image est découpée en tuiles, on
// garde les sombres, les claires ou toutes selon un seuil, et on les dessine
// en formes nettes (carré, croix, rond, losange) sur l'image, une couleur
// unie ou rien.
//
// Passes : tiles (couleur moyenne par tuile, cible cols × rows) → mosaic.

import { defineEffect } from '../contract'
import { tileGrid } from './grid'
import mosaicFrag from './mosaic.frag?raw'
import tilesFrag from './tiles.frag?raw'

export default defineEffect({
  id: 'mosaic',
  name: 'Mosaïque',
  category: 'Tramage',
  description: 'Grille de formes (carré, croix, rond, losange) sur les tuiles sombres ou claires.',
  params: {
    gridMode: {
      type: 'enum',
      label: 'Grille',
      group: 'Grille',
      default: 'count',
      options: [
        { value: 'count', label: 'Nombre' },
        { value: 'size', label: 'Taille' },
      ],
    },
    tiles: { type: 'int', label: 'Tuiles', group: 'Grille', default: 24, min: 1, max: 400, step: 1, visibleIf: { param: 'gridMode', equals: 'count' } },
    tileSize: {
      type: 'number',
      label: 'Taille',
      group: 'Grille',
      unit: 'px',
      default: 48,
      min: 2,
      max: 2000,
      step: 0.5,
      scale: 'log',
      visibleIf: { param: 'gridMode', equals: 'size' },
    },
    spacing: { type: 'number', label: 'Espacement', group: 'Grille', unit: 'px', default: 0, min: 0, max: 500, step: 0.5, animatable: true },

    keep: {
      type: 'enum',
      label: 'Garder',
      group: 'Tuiles',
      default: 'dark',
      options: [
        { value: 'dark', label: 'Sombres' },
        { value: 'light', label: 'Claires' },
        { value: 'all', label: 'Toutes' },
      ],
    },
    threshold: {
      type: 'number',
      label: 'Seuil',
      group: 'Tuiles',
      default: 0.5,
      min: 0,
      max: 1,
      step: 0.001,
      animatable: true,
      visibleIf: { param: 'keep', equals: ['dark', 'light'] },
    },

    shape: {
      type: 'enum',
      label: 'Forme',
      group: 'Forme',
      default: 'plus',
      options: [
        { value: 'square', label: 'Carré' },
        { value: 'plus', label: 'Croix +' },
        { value: 'cross', label: 'Croix ×' },
        { value: 'circle', label: 'Rond' },
        { value: 'diamond', label: 'Losange' },
      ],
    },
    shapeSize: { type: 'number', label: 'Taille', group: 'Forme', default: 0.7, min: 0, max: 1, step: 0.001, animatable: true },
    armWidth: {
      type: 'number',
      label: 'Épaisseur',
      group: 'Forme',
      default: 0.16,
      min: 0.02,
      max: 1,
      step: 0.001,
      animatable: true,
      visibleIf: { param: 'shape', equals: ['plus', 'cross'] },
    },
    invert: { type: 'bool', label: 'Inverser', group: 'Forme', default: false },

    fill: {
      type: 'enum',
      label: 'Couleur',
      group: 'Couleur',
      default: 'color',
      options: [
        { value: 'color', label: 'Unie' },
        { value: 'tile', label: 'Tuile' },
      ],
    },
    color: { type: 'color', label: 'Teinte', group: 'Couleur', default: '#ffffff', animatable: true, visibleIf: { param: 'fill', equals: 'color' } },
    background: {
      type: 'enum',
      label: 'Fond',
      group: 'Couleur',
      default: 'color',
      options: [
        { value: 'image', label: 'Image' },
        { value: 'color', label: 'Couleur' },
        { value: 'none', label: 'Aucun' },
      ],
    },
    bgColor: { type: 'color', label: 'Fond', group: 'Couleur', default: '#829084', animatable: true, visibleIf: { param: 'background', equals: 'color' } },
  },
  passes: [
    {
      id: 'tiles',
      frag: tilesFrag,
      size: (p, ctx) => tileGrid(ctx.imageWidth, ctx.imageHeight, String(p.gridMode), Number(p.tiles), Number(p.tileSize)),
      filter: 'nearest',
    },
    { frag: mosaicFrag, inputs: { u_tileTex: 'pass:tiles' } },
  ],
})
