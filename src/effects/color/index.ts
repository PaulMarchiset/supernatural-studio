// Couleur : l'étalonnage de base en un seul calque. Teinte / saturation /
// vibrance (globales et par gamme), balance des tons, courbes RVB et par
// canal, LUT 3D .cube, noir et blanc ou dégradé. Une passe GPU.

import { defineEffect, type ParamSchemaMap } from '../contract'
import frag from './color.frag?raw'
import { colorUniforms, RANGES } from './color'

const DIAGONAL: [number, number][] = [
  [0, 0],
  [1, 1],
]

/** Teinte / saturation / luminosité de chaque gamme, visibles quand la gamme est choisie. */
const rangeParams: ParamSchemaMap = Object.fromEntries(
  RANGES.flatMap((r) => {
    const visibleIf = { param: 'range', equals: r.key }
    return [
      [`hue${r.key}`, { type: 'number', label: 'Teinte', unit: '°', group: 'Gammes', default: 0, min: -60, max: 60, step: 0.5, animatable: true, visibleIf }],
      [`sat${r.key}`, { type: 'number', label: 'Saturation', unit: '%', group: 'Gammes', default: 0, min: -100, max: 100, step: 1, animatable: true, visibleIf }],
      [`lum${r.key}`, { type: 'number', label: 'Luminosité', unit: '%', group: 'Gammes', default: 0, min: -100, max: 100, step: 1, animatable: true, visibleIf }],
    ]
  }),
)

const curve = (label: string, channel: string) =>
  ({ type: 'curve', label, group: 'Courbes', default: DIAGONAL, visibleIf: { param: 'channel', equals: channel } }) as const

export default defineEffect({
  id: 'color',
  name: 'Couleur',
  category: 'Couleur',
  description: 'Teinte, saturation, courbes, balance des tons, LUT .cube, noir et blanc.',
  params: {
    hue: { type: 'number', label: 'Teinte', unit: '°', default: 0, min: -180, max: 180, step: 0.5, animatable: true },
    saturation: { type: 'number', label: 'Saturation', unit: '%', default: 0, min: -100, max: 100, step: 1, animatable: true },
    vibrance: { type: 'number', label: 'Vibrance', unit: '%', default: 0, min: -100, max: 100, step: 1, animatable: true },

    channel: {
      type: 'enum',
      label: 'Canal',
      group: 'Courbes',
      default: 'rgb',
      options: [
        { value: 'rgb', label: 'RVB' },
        { value: 'r', label: 'Rouge' },
        { value: 'g', label: 'Vert' },
        { value: 'b', label: 'Bleu' },
      ],
    },
    curve: curve('RVB', 'rgb'),
    curveR: curve('Rouge', 'r'),
    curveG: curve('Vert', 'g'),
    curveB: curve('Bleu', 'b'),

    range: { type: 'enum', label: 'Gamme', group: 'Gammes', default: RANGES[0].key, options: RANGES.map((r) => ({ value: r.key, label: r.label })) },
    ...rangeParams,

    shadows: { type: 'color', label: 'Ombres', group: 'Balance', default: '#ffffff', animatable: true },
    midtones: { type: 'color', label: 'Tons moyens', group: 'Balance', default: '#ffffff', animatable: true },
    highlights: { type: 'color', label: 'Hautes lumières', group: 'Balance', default: '#ffffff', animatable: true },
    balance: { type: 'number', label: 'Équilibre', group: 'Balance', default: 0, min: -100, max: 100, step: 1, animatable: true },

    lut: { type: 'asset', label: 'Fichier', group: 'LUT', default: null, import: 'cube' },
    lutAmount: { type: 'number', label: 'Intensité', unit: '%', group: 'LUT', default: 100, min: 0, max: 100, step: 1, animatable: true },

    mono: {
      type: 'enum',
      label: 'Mode',
      group: 'Noir et blanc',
      default: 'off',
      options: [
        { value: 'off', label: 'Couleur' },
        { value: 'bw', label: 'N et B' },
        { value: 'map', label: 'Dégradé' },
      ],
    },
    monoGradient: {
      type: 'gradient',
      label: 'Dégradé',
      group: 'Noir et blanc',
      default: [
        { pos: 0, color: '#14182e' },
        { pos: 1, color: '#f3e7cf' },
      ],
      visibleIf: { param: 'mono', equals: 'map' },
    },
    monoAmount: { type: 'number', label: 'Mélange', unit: '%', group: 'Noir et blanc', default: 100, min: 0, max: 100, step: 1, animatable: true, visibleIf: { param: 'mono', equals: ['bw', 'map'] } },
  },
  passes: [{ frag, uniforms: colorUniforms }],
})
