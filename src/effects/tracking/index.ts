// Suivi : habillage « vision par ordinateur » posé sur l'image — points
// saillants détectés (coins, petites taches claires), cadres rouges, points
// verts, coordonnées « x: 985  y: 649 » en px de l'image pleine résolution,
// arcs blancs pointillés entre des points.
//
// Photo (ou vidéo non analysée) : analysis (grille fixe, luminance
// perceptuelle) → CPU `tracking.features` (détection à chaque image) → overlay.
// Vidéo analysée (bouton « Analyser », src-tauri/src/analysis.rs) : CPU
// `tracking.tracks` lit les points suivis à l'image courante → overlay.
// Tracé GPU, tailles en px image × u_pxScale.

import { defineEffect, type ResolvedParams } from '../contract'
import analysisFrag from './analysis.frag?raw'
import { glslGlyphConstants, glyphAssets } from './glyphs'
import { analysisGrid, featureArgs, glslLayoutConstants, MAX_ARCS, MAX_POINTS, trackArgs, trackInfo } from './layout'
import overlayFrag from './overlay.frag?raw'

const analysed = (p: ResolvedParams) => trackInfo(p.analysis) !== null

export default defineEffect({
  id: 'tracking',
  name: 'Suivi',
  category: 'Graphisme',
  description: 'Points détectés, cadres, coordonnées et arcs pointillés, façon vision par ordinateur.',
  params: {
    count: { type: 'int', label: 'Points', group: 'Détection', default: 40, min: 1, max: MAX_POINTS, step: 1, animatable: true },
    threshold: { type: 'number', label: 'Seuil', group: 'Détection', default: 0.15, min: 0, max: 1, step: 0.001, animatable: true },
    seed: { type: 'int', label: 'Graine', group: 'Détection', default: 1, min: 0, max: 9999, step: 1 },
    appear: { type: 'number', label: 'Apparition', group: 'Détection', unit: 'im', default: 12, min: 0, max: 120, step: 1, animatable: true },

    boxShare: { type: 'number', label: 'Cadres', group: 'Cadres', default: 0.8, min: 0, max: 1, step: 0.01, animatable: true },
    boxSize: { type: 'number', label: 'Taille', group: 'Cadres', unit: 'px', default: 60, min: 4, max: 2000, step: 0.5, scale: 'log', animatable: true },
    boxVariation: { type: 'number', label: 'Variation', group: 'Cadres', default: 0.8, min: 0, max: 1, step: 0.01, animatable: true },
    dotSize: { type: 'number', label: 'Points', group: 'Cadres', unit: 'px', default: 8, min: 0, max: 100, step: 0.1, scale: 'log', animatable: true },

    labelShare: { type: 'number', label: 'Étiquettes', group: 'Texte', default: 0.5, min: 0, max: 1, step: 0.01, animatable: true },
    textSize: { type: 'number', label: 'Taille', group: 'Texte', unit: 'px', default: 28, min: 4, max: 400, step: 0.5, scale: 'log', animatable: true },
    snap: { type: 'int', label: 'Pas', group: 'Texte', unit: 'px', default: 1, min: 1, max: 16, step: 1 },

    arcs: { type: 'int', label: 'Arcs', group: 'Arcs', default: 8, min: 0, max: MAX_ARCS, step: 1, animatable: true },
    dashLength: { type: 'number', label: 'Pointillés', group: 'Arcs', unit: 'px', default: 12, min: 1, max: 400, step: 0.5, scale: 'log', animatable: true },
    arrows: { type: 'bool', label: 'Flèches', group: 'Arcs', default: true },

    lineWidth: { type: 'number', label: 'Épaisseur', group: 'Trait', unit: 'px', default: 2, min: 0.25, max: 40, step: 0.05, scale: 'log', animatable: true },

    boxColor: { type: 'color', label: 'Cadres', group: 'Couleur', default: '#e8323c', animatable: true },
    dotColor: { type: 'color', label: 'Points', group: 'Couleur', default: '#2bf04a', animatable: true },
    textColor: { type: 'color', label: 'Texte', group: 'Couleur', default: '#3158e0', animatable: true },
    arcColor: { type: 'color', label: 'Arcs', group: 'Couleur', default: '#ffffff', animatable: true },

    overlayOnly: { type: 'bool', label: 'Tracé seul', default: false },
    analysis: { type: 'json', label: 'Analyse', default: null, hidden: true },
  },
  analysis: { kind: 'tracking', param: 'analysis' },
  textures: {
    glyphs: { key: () => 'inter-tight-500-v1', build: async () => (await glyphAssets()).atlas },
    metrics: { key: () => 'inter-tight-500-v1', build: async () => (await glyphAssets()).metrics },
  },
  passes: [
    {
      id: 'analysis',
      frag: analysisFrag,
      // Vidéo analysée : l'image n'est pas lue, la passe ne sert que d'entrée minuscule.
      size: (p, ctx) => (analysed(p) ? [8, 8] : analysisGrid(ctx.imageWidth, ctx.imageHeight)),
      filter: 'nearest',
    },
    {
      kind: 'cpu',
      id: 'points',
      op: 'tracking.features',
      input: 'pass:analysis',
      enabled: (p) => !analysed(p),
      // Suivi en direct (Rust) : un état par calque, séparé aperçu / export.
      args: (p, ctx) => ({ ...featureArgs(ctx.imageWidth, ctx.imageHeight, Number(p.seed)), slot: `${ctx.layerId ?? ''}:${ctx.exporting ? 'x' : 'p'}`, frame: ctx.frame }),
    },
    {
      kind: 'cpu',
      id: 'points',
      op: 'tracking.tracks',
      input: 'pass:analysis',
      enabled: analysed,
      args: (p, ctx) => trackArgs(trackInfo(p.analysis)!, ctx.time, ctx.imageWidth, ctx.imageHeight, Number(p.seed)),
    },
    {
      frag: glslLayoutConstants() + glslGlyphConstants() + overlayFrag,
      inputs: { u_points: 'pass:points', u_glyphs: 'texture:glyphs', u_metrics: 'texture:metrics' },
    },
  ],
})
