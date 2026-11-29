// Flou : gaussien (pyramide ×2, rapide même sur de grands rayons), mouvement,
// zoom et rotation (deux itérations directionnelles). En lumière linéaire.

import { gaussianPyramidPasses } from '../../shaderlib/pyramid'
import { defineEffect, type PassContext, type ResolvedParams } from '../contract'
import directionalFrag from './directional.frag?raw'
import { directionalTaps } from './plan'

const MODES = [
  { value: 'gaussian', label: 'Gaussien' },
  { value: 'motion', label: 'Mouvement' },
  { value: 'zoom', label: 'Zoom' },
  { value: 'spin', label: 'Rotation' },
] as const

const isGauss = (p: ResolvedParams) => p.mode === 'gaussian'

/** Réglages des flous directionnels, en px de rendu. */
function directional(p: ResolvedParams, ctx: PassContext) {
  const w = ctx.inputWidth
  const h = ctx.inputHeight
  const [cx, cy] = p.centre as [number, number]
  const center: [number, number] = [cx * w, cy * h]
  // Distance du centre au coin le plus éloigné : déplacement maximal en zoom / rotation.
  const far = Math.max(Math.hypot(center[0], center[1]), Math.hypot(w - center[0], center[1]), Math.hypot(center[0], h - center[1]), Math.hypot(w - center[0], h - center[1]))
  if (p.mode === 'motion') {
    const len = (p.distance as number) * ctx.pxScale
    const a = ((p.angle as number) * Math.PI) / 180
    return { kind: 0, motion: [Math.cos(a) * len, Math.sin(a) * len] as [number, number], center, range: 0, travel: len }
  }
  if (p.mode === 'zoom') {
    const range = -Math.log(1 - Math.min(95, p.amount as number) / 100)
    return { kind: 1, motion: [0, 0] as [number, number], center, range, travel: range * far }
  }
  const range = ((p.spin as number) * Math.PI) / 180
  return { kind: 2, motion: [0, 0] as [number, number], center, range, travel: range * far }
}

export default defineEffect({
  id: 'blur',
  name: 'Flou',
  category: 'Flou',
  description: 'Flou gaussien, de mouvement, de zoom ou de rotation, en lumière linéaire.',
  params: {
    mode: { type: 'enum', label: 'Type', default: 'gaussian', options: [...MODES] },
    radius: {
      type: 'number',
      label: 'Rayon',
      unit: 'px',
      default: 12,
      min: 0,
      max: 1500,
      step: 0.1,
      scale: 'log',
      animatable: true,
      visibleIf: { param: 'mode', equals: 'gaussian' },
    },
    distance: {
      type: 'number',
      label: 'Distance',
      unit: 'px',
      default: 60,
      min: 0,
      max: 3000,
      step: 0.5,
      scale: 'log',
      animatable: true,
      visibleIf: { param: 'mode', equals: 'motion' },
    },
    angle: {
      type: 'number',
      label: 'Angle',
      unit: '°',
      default: 0,
      min: -180,
      max: 180,
      step: 0.5,
      animatable: true,
      visibleIf: { param: 'mode', equals: 'motion' },
    },
    amount: {
      type: 'number',
      label: 'Force',
      unit: '%',
      default: 15,
      min: 0,
      max: 95,
      step: 0.1,
      animatable: true,
      visibleIf: { param: 'mode', equals: 'zoom' },
    },
    spin: {
      type: 'number',
      label: 'Angle',
      unit: '°',
      default: 8,
      min: 0,
      max: 180,
      step: 0.1,
      animatable: true,
      visibleIf: { param: 'mode', equals: 'spin' },
    },
    centre: {
      type: 'point',
      label: 'Centre',
      default: [0.5, 0.5],
      animatable: true,
      visibleIf: { param: 'mode', equals: ['zoom', 'spin'] },
    },
  },
  passes: [
    ...gaussianPyramidPasses<ResolvedParams, PassContext>((p, ctx) => (p.radius as number) * ctx.pxScale, isGauss),
    {
      frag: directionalFrag,
      repeat: 2,
      enabled: (p, ctx) => !isGauss(p) && directional(p, ctx).travel > 0.5,
      uniforms: (p, ctx) => {
        const d = directional(p, ctx)
        const t = directionalTaps(d.travel)
        return {
          u_kind: d.kind,
          u_motionPx: d.motion,
          u_centerPx: d.center,
          u_range: d.range,
          u_taps: t.taps,
          u_step: t.steps[ctx.iteration === 0 ? 0 : 1],
        }
      },
    },
  ],
})
