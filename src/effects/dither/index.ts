// Tramage : Bayer, bruit bleu, points fractals (Dither3D) sur GPU ; diffusion
// d'erreur (Floyd–Steinberg, Atkinson, Jarvis, Stucki) sur CPU, op Rust
// `dither.error-diffusion`. Couleurs : par canal, palette (OKLab), dégradé.
// Tout en lumière linéaire, option perceptuelle (sRGB / OKLab L).
//
// Passes : grid (moyenne par « pixel » de tramage) → CPU (diffusion) — ces
// deux passes ne tournent qu'en mode Diffusion — → dither (motif ordonné, ou
// lecture de la grille diffusée).

import { defineEffect, type GradientStop, type ResolvedParams } from '../contract'
import common from './common.frag?raw'
import ditherFrag from './dither.frag?raw'
import gridFrag from './grid.frag?raw'
import { bayerTexture, blueNoiseTexture, diffusionGrid, dotTexture, flatVec3, gradientLevels, paletteColors, rampTexture } from './patterns'

const MAX_PALETTE = 16
const isDiffusion = (p: ResolvedParams) => p.method === 'diffusion'
const sideOf = (v: unknown, fallback: number) => Number(v) || fallback

export default defineEffect({
  id: 'dither',
  name: 'Tramage',
  category: 'Tramage',
  description: 'Bayer, bruit bleu, points fractals ou diffusion d’erreur ; par canal, palette ou dégradé.',
  params: {
    method: {
      type: 'enum',
      label: 'Méthode',
      default: 'bayer',
      options: [
        { value: 'bayer', label: 'Bayer' },
        { value: 'noise', label: 'Bruit bleu' },
        { value: 'dots', label: 'Points' },
        { value: 'diffusion', label: 'Diffusion' },
      ],
    },
    bayerSize: {
      type: 'enum',
      label: 'Matrice',
      default: '4',
      options: [
        { value: '2', label: '2×2' },
        { value: '4', label: '4×4' },
        { value: '8', label: '8×8' },
      ],
      visibleIf: { param: 'method', equals: 'bayer' },
    },
    dotsPerSide: {
      type: 'enum',
      label: 'Motif',
      default: '4',
      options: [
        { value: '2', label: '2×2' },
        { value: '4', label: '4×4' },
        { value: '8', label: '8×8' },
      ],
      visibleIf: { param: 'method', equals: 'dots' },
    },
    kernel: {
      type: 'enum',
      label: 'Noyau',
      default: 'floyd-steinberg',
      options: [
        { value: 'floyd-steinberg', label: 'Floyd–Steinberg' },
        { value: 'atkinson', label: 'Atkinson' },
        { value: 'jarvis', label: 'Jarvis' },
        { value: 'stucki', label: 'Stucki' },
      ],
      visibleIf: { param: 'method', equals: 'diffusion' },
    },
    serpentine: { type: 'bool', label: 'Serpentin', default: true, visibleIf: { param: 'method', equals: 'diffusion' } },
    size: { type: 'number', label: 'Taille', unit: 'px', default: 3, min: 1, max: 64, step: 0.1, scale: 'log', animatable: true },
    angle: {
      type: 'number',
      label: 'Angle',
      unit: '°',
      default: 0,
      min: -45,
      max: 45,
      step: 0.1,
      animatable: true,
      visibleIf: { param: 'method', equals: ['bayer', 'noise', 'dots'] },
    },
    pixelate: { type: 'bool', label: 'Pixeliser', default: true, visibleIf: { param: 'method', equals: ['bayer', 'noise'] } },
    variation: {
      type: 'number',
      label: 'Variation',
      help: 'Les tons sombres espacent les points (0) ou les rapetissent (1).',
      default: 0.3,
      min: 0,
      max: 1,
      step: 0.01,
      animatable: true,
      visibleIf: { param: 'method', equals: 'dots' },
    },
    sharpness: {
      type: 'number',
      label: 'Netteté',
      default: 1,
      min: 0.05,
      max: 8,
      step: 0.01,
      scale: 'log',
      animatable: true,
      visibleIf: { param: 'method', equals: 'dots' },
    },
    colorMode: {
      type: 'enum',
      label: 'Couleurs',
      group: 'Couleur',
      default: 'gradient',
      options: [
        { value: 'channels', label: 'Par canal' },
        { value: 'palette', label: 'Palette' },
        { value: 'gradient', label: 'Dégradé' },
      ],
    },
    levels: {
      type: 'int',
      label: 'Niveaux',
      group: 'Couleur',
      default: 2,
      min: 2,
      max: 16,
      step: 1,
      visibleIf: { param: 'colorMode', equals: ['channels', 'gradient'] },
    },
    palette: {
      type: 'palette',
      label: 'Palette',
      group: 'Couleur',
      default: ['#0d0d0d', '#f2f2f2', '#e63b2e', '#2b59c3'],
      minItems: 1,
      maxItems: MAX_PALETTE,
      visibleIf: { param: 'colorMode', equals: 'palette' },
    },
    gradient: {
      type: 'gradient',
      label: 'Dégradé',
      group: 'Couleur',
      default: [
        { pos: 0, color: '#000000' },
        { pos: 1, color: '#ffffff' },
      ],
      visibleIf: { param: 'colorMode', equals: 'gradient' },
    },
    perceptual: {
      type: 'bool',
      label: 'Perceptuel',
      group: 'Couleur',
      help: 'Trame en sRGB / OKLab L au lieu de la lumière linéaire : plus de détail dans les ombres, tons moyens plus clairs.',
      default: false,
    },
    contrast: { type: 'number', label: 'Contraste', group: 'Ton', default: 1, min: 0, max: 4, step: 0.01, animatable: true },
    threshold: { type: 'number', label: 'Seuil', group: 'Ton', default: 0.5, min: 0, max: 1, step: 0.001, animatable: true },
  },
  textures: {
    bayer: { key: (p) => String(p.bayerSize), build: (p) => bayerTexture(sideOf(p.bayerSize, 4)) },
    noise: { key: () => 'v1', build: () => blueNoiseTexture() },
    dots: { key: (p) => String(p.dotsPerSide), build: (p) => dotTexture(sideOf(p.dotsPerSide, 4)) },
    ramp: { key: (p) => String(p.dotsPerSide), build: (p) => rampTexture(sideOf(p.dotsPerSide, 4)) },
  },
  passes: [
    {
      id: 'grid',
      enabled: isDiffusion,
      frag: common + gridFrag,
      size: (p, ctx) => diffusionGrid(ctx.imageWidth, ctx.imageHeight, ctx.inputWidth, ctx.inputHeight, Number(p.size), ctx.exporting),
      filter: 'nearest',
    },
    {
      kind: 'cpu',
      id: 'diffused',
      enabled: isDiffusion,
      op: 'dither.error-diffusion',
      input: 'pass:grid',
      args: (p) => {
        const pal = paletteColors(p.palette as string[], MAX_PALETTE)
        return {
          kernel: p.kernel,
          serpentine: Boolean(p.serpentine),
          mode: p.colorMode,
          levels: Number(p.levels),
          perceptual: Boolean(p.perceptual),
          palette: p.colorMode === 'palette' ? pal.linear : [],
          colors: p.colorMode === 'gradient' ? gradientLevels(p.gradient as GradientStop[], Number(p.levels)) : [],
        }
      },
    },
    {
      frag: common + ditherFrag,
      inputs: { u_bayer: 'texture:bayer', u_noise: 'texture:noise', u_dots: 'texture:dots', u_ramp: 'texture:ramp' },
      uniforms: (p) => ({ u_palLab: flatVec3(paletteColors(p.palette as string[], MAX_PALETTE).oklab, MAX_PALETTE) }),
    },
  ],
})
