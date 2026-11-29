// Verre cannelé : l'image vue à travers une vitre striée de bandes. Chaque
// bande est une carte de déplacement remplie d'un dégradé (dent de scie,
// triangle, sinus, lentille) ; flou directionnel optionnel avant, comme le
// flou de mouvement + Déplacement de Photoshop.

import { defineEffect, type PassContext, type ResolvedParams } from '../contract'
import blurFrag from './blur.frag?raw'
import frag from './ribbed-glass.frag?raw'
import { blurTaps, DIRECTIONS, geometry, PROFILES } from './glass'

const indexOf = (list: readonly { value: string }[], v: unknown) => Math.max(0, list.findIndex((o) => o.value === v))

function geom(p: ResolvedParams, ctx: PassContext) {
  return geometry(
    {
      width: p.width as number,
      angle: p.angle as number,
      phase: p.phase as number,
      speed: p.speed as number,
      amount: p.amount as number,
      direction: indexOf(DIRECTIONS, p.direction),
      alternate: p.alternate === true,
      profile: indexOf(PROFILES, p.profile),
    },
    ctx.width,
    ctx.height,
    ctx.pxScale,
    ctx.time,
  )
}

export default defineEffect({
  id: 'ribbed-glass',
  name: 'Verre cannelé',
  category: 'Déformation',
  description: "L'image vue à travers une vitre striée : chaque bande en montre une copie décalée.",
  params: {
    width: { type: 'number', label: 'Largeur', unit: 'px', group: 'Bandes', default: 60, min: 2, max: 2000, step: 0.5, scale: 'log', animatable: true },
    angle: { type: 'number', label: 'Angle', unit: '°', group: 'Bandes', default: 0, min: -180, max: 180, step: 0.5, animatable: true },
    phase: { type: 'number', label: 'Décalage', group: 'Bandes', default: 0, min: -50, max: 50, step: 0.01, animatable: true, help: 'En bandes' },
    speed: { type: 'number', label: 'Défilement', unit: '/s', group: 'Bandes', default: 0, min: -10, max: 10, step: 0.05, animatable: true, help: 'Bandes par seconde' },
    profile: { type: 'enum', label: 'Profil', group: 'Bandes', default: 'sawtooth', options: [...PROFILES] },
    amount: { type: 'number', label: 'Force', unit: 'px', group: 'Déplacement', default: 80, min: 0, max: 1000, step: 0.5, animatable: true },
    direction: { type: 'enum', label: 'Sens', group: 'Déplacement', default: 'along', options: [...DIRECTIONS] },
    alternate: { type: 'bool', label: 'Alterner', group: 'Déplacement', default: false, animatable: true },
    blur: { type: 'number', label: 'Flou', unit: 'px', group: 'Verre', default: 0, min: 0, max: 1000, step: 0.5, animatable: true, help: 'Le long des bandes' },
    dispersion: { type: 'number', label: 'Aberration', unit: '%', group: 'Verre', default: 0, min: 0, max: 50, step: 0.1, animatable: true },
    highlight: { type: 'number', label: 'Reflet', group: 'Verre', default: 0, min: 0, max: 2, step: 0.01, animatable: true },
    highlightWidth: { type: 'number', label: 'Largeur reflet', unit: 'px', group: 'Verre', default: 3, min: 0.5, max: 200, step: 0.5, scale: 'log', animatable: true },
    shadow: { type: 'number', label: 'Ombre', group: 'Verre', default: 0, min: 0, max: 1, step: 0.01, animatable: true },
  },
  passes: [
    {
      frag: blurFrag,
      repeat: 2,
      enabled: (p) => (p.blur as number) > 0,
      uniforms: (p, ctx) => {
        const b = blurTaps((p.blur as number) * ctx.pxScale)
        return { u_dir: geom(p, ctx).t, u_taps: b.taps, u_step: b.steps[ctx.iteration === 0 ? 0 : 1] }
      },
    },
    {
      frag,
      uniforms: (p, ctx) => {
        const g = geom(p, ctx)
        return {
          u_center: g.center,
          u_t: g.t,
          u_n: g.n,
          u_bandPx: g.bandPx,
          u_shift: g.shift,
          u_amountPx: g.amountPx,
          u_hlPx: (p.highlightWidth as number) * ctx.pxScale,
        }
      },
    },
  ],
})
