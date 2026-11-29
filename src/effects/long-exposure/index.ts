// Pose longue (ICM, « intentional camera movement ») : l'image est la moyenne,
// en lumière linéaire, de nombreuses copies décalées le long de la trajectoire
// de l'appareil — dérive qui accélère puis ralentit, tremblé, petites boucles
// irrégulières, rotation, zoom. Distances en % de la diagonale (même rendu en
// aperçu, sur un JPEG ou sur un RAW). Les hautes lumières bavent naturellement ;
// le profil d'exposition laisse une image fantôme nette.
//
// Passes : « acc » (moyenne, ≤ 32 échantillons par itération), « hi » (excès
// des hautes lumières, seulement si réglé), puis le résultat.

import { defineEffect, type PassContext, type ResolvedParams } from '../contract'
import accumulateFrag from './accumulate.frag?raw'
import finishFrag from './finish.frag?raw'
import { tapsFor } from './params'
import { chunkUniforms, effectiveCount, MAX_COPIES, passCount, PRESETS } from './trajectory'

const perso = { param: 'style', equals: 'perso' }

const repeat = (p: ResolvedParams) => passCount(tapsFor(p, 0).length)
const chunk = (mode: number) => (p: ResolvedParams, ctx: PassContext) => ({
  ...chunkUniforms(tapsFor(p, ctx.time), ctx.iteration),
  u_mode: mode,
})

export default defineEffect({
  id: 'long-exposure',
  name: 'Pose longue',
  category: 'Flou',
  description: "Copies décalées le long d'un mouvement d'appareil, moyennées en lumière linéaire.",
  params: {
    style: {
      type: 'enum',
      label: 'Geste',
      default: 'foret',
      options: [
        { value: 'doux', label: 'Doux' },
        { value: 'foret', label: 'Forêt' },
        { value: 'file', label: 'Filé' },
        { value: 'tourbillon', label: 'Tourbillon' },
        { value: 'perso', label: 'Personnalisé' },
      ],
    },
    intensite: { type: 'number', label: 'Intensité', unit: '%', default: 100, min: 0, max: 200, step: 0.5, animatable: true },
    angle: { type: 'number', label: 'Angle', unit: '°', default: -60, min: -180, max: 180, step: 0.5, animatable: true },
    graine: { type: 'int', label: 'Graine', default: 1, min: 0, max: 999 },
    evolution: { type: 'number', label: 'Évolution', unit: '/s', default: 0, min: 0, max: 10, step: 0.01, animatable: true, help: 'Le geste change avec le temps' },
    copies: { type: 'int', label: 'Copies', default: 95, min: 2, max: MAX_COPIES, help: '32 par passe (+1 par fantôme)' },
    ancrage: {
      type: 'enum',
      label: 'Ancrage',
      default: 'debut',
      options: [
        { value: 'debut', label: 'Début' },
        { value: 'milieu', label: 'Milieu' },
        { value: 'fin', label: 'Fin' },
      ],
    },

    // Personnalisé : distances en % de la diagonale de l'image. Défauts = Forêt.
    derive: { type: 'number', label: 'Dérive', group: 'Geste', unit: '%', default: PRESETS.foret.drift, min: 0, max: 25, step: 0.05, animatable: true, visibleIf: perso },
    elan: { type: 'number', label: 'Élan', group: 'Geste', default: PRESETS.foret.ease, min: 0, max: 1, step: 0.01, animatable: true, visibleIf: perso, help: 'Accélère puis ralentit' },
    courbe: { type: 'number', label: 'Courbe', group: 'Geste', default: PRESETS.foret.bend, min: 0, max: 1, step: 0.01, animatable: true, visibleIf: perso },
    tremblement: { type: 'number', label: 'Tremblé', group: 'Geste', unit: '%', default: PRESETS.foret.shake, min: 0, max: 5, step: 0.01, animatable: true, visibleIf: perso },
    frequence: { type: 'number', label: 'Fréquence', group: 'Geste', default: PRESETS.foret.shakeFreq, min: 0.5, max: 64, step: 0.1, scale: 'log', animatable: true, visibleIf: perso },
    boucle: { type: 'number', label: 'Boucles', group: 'Geste', unit: '%', default: PRESETS.foret.loopRadius, min: 0, max: 5, step: 0.01, animatable: true, visibleIf: perso },
    tours: { type: 'number', label: 'Tours', group: 'Geste', default: PRESETS.foret.loopTurns, min: 0, max: 40, step: 0.1, animatable: true, visibleIf: perso },
    phase: { type: 'number', label: 'Phase', group: 'Geste', unit: '°', default: 0, min: -360, max: 360, step: 1, animatable: true, visibleIf: perso },
    variation: { type: 'number', label: 'Irrégularité', group: 'Geste', default: PRESETS.foret.loopVariation, min: 0, max: 1, step: 0.01, animatable: true, visibleIf: perso },
    rotation: { type: 'number', label: 'Rotation', group: 'Geste', unit: '°', default: 0, min: -180, max: 180, step: 0.1, animatable: true, visibleIf: perso },
    zoom: { type: 'number', label: 'Zoom', group: 'Geste', unit: '%', default: 0, min: -90, max: 300, step: 0.1, animatable: true, visibleIf: perso },
    centre: { type: 'point', label: 'Centre', group: 'Geste', default: [0.5, 0.5], animatable: true, visibleIf: { param: 'style', equals: ['perso', 'tourbillon'] } },

    profil: {
      type: 'enum',
      label: 'Profil',
      group: 'Exposition',
      default: 'debut',
      options: [
        { value: 'uniforme', label: 'Uniforme' },
        { value: 'debut', label: 'Début marqué' },
        { value: 'fin', label: 'Fin marquée' },
        { value: 'debutFin', label: 'Début + fin' },
        { value: 'trainee', label: 'Traînée' },
      ],
    },
    fantome: {
      type: 'number',
      label: 'Fantôme',
      group: 'Exposition',
      unit: '%',
      default: 20,
      min: 0,
      max: 100,
      step: 0.5,
      animatable: true,
      visibleIf: { param: 'profil', equals: ['debut', 'fin', 'debutFin', 'trainee'] },
    },
    lissage: { type: 'bool', label: 'Lisser', group: 'Exposition', default: true, help: 'Grain au lieu de copies distinctes' },

    gain: { type: 'number', label: 'Gain', group: 'Rendu', unit: 'IL', default: 0, min: -4, max: 4, step: 0.01, animatable: true },
    hautesLumieres: { type: 'number', label: 'Hautes lum.', group: 'Rendu', unit: '%', default: 25, min: 0, max: 100, step: 0.5, animatable: true, help: 'Somme bornée au lieu de la moyenne' },
    seuil: { type: 'number', label: 'Seuil', group: 'Rendu', default: 0.6, min: 0, max: 4, step: 0.01, animatable: true },
    melange: { type: 'number', label: 'Mélange', group: 'Rendu', unit: '%', default: 100, min: 0, max: 100, step: 0.5, animatable: true },
  },
  passes: [
    { id: 'acc', frag: accumulateFrag, format: 'rgba32f', filter: 'nearest', repeat, uniforms: chunk(0) },
    {
      id: 'hi',
      frag: accumulateFrag,
      format: 'rgba32f',
      filter: 'nearest',
      repeat,
      uniforms: chunk(1),
      enabled: (p) => Number(p.hautesLumieres) > 0,
    },
    {
      frag: finishFrag,
      inputs: { u_acc: 'pass:acc' },
      uniforms: (p, ctx) => ({ u_neff: effectiveCount(tapsFor(p, ctx.time)) }),
    },
  ],
})
