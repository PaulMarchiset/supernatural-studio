// Modèle du projet, sérialisable en JSON. Aucune dépendance à GL ou React.

import type { DevelopParams, VideoInfo } from '../platform/types'
import type { ParamValue, Vec2 } from './params'
import type { AudioClip, SoundSettings } from './audio'

export type { DevelopParams, VideoInfo }

export const BLEND_MODES = [
  'normal',
  'darken',
  'multiply',
  'color-burn',
  'lighten',
  'screen',
  'color-dodge',
  'overlay',
  'soft-light',
  'hard-light',
  'difference',
  'exclusion',
  'hue',
  'saturation',
  'color',
  'luminosity',
] as const

export type BlendMode = (typeof BLEND_MODES)[number]

export const BLEND_LABELS: Record<BlendMode, string> = {
  normal: 'Normal',
  darken: 'Obscurcir',
  multiply: 'Produit',
  'color-burn': 'Densité couleur +',
  lighten: 'Éclaircir',
  screen: 'Superposition (écran)',
  'color-dodge': 'Densité couleur −',
  overlay: 'Incrustation',
  'soft-light': 'Lumière tamisée',
  'hard-light': 'Lumière crue',
  difference: 'Différence',
  exclusion: 'Exclusion',
  hue: 'Teinte',
  saturation: 'Saturation',
  color: 'Couleur',
  luminosity: 'Luminosité',
}

/**
 * Courbe d'une image-clé vers la suivante : absente = linéaire, 'hold' =
 * maintien (saut à la suivante), ou Bézier cubique [x1, y1, x2, y2] comme en
 * CSS / After Effects (x dans 0..1, y libre : dépassement possible).
 */
export type Ease = 'hold' | [number, number, number, number]

/** Image-clé : temps en secondes, valeur du type du paramètre. */
export interface Keyframe<T = ParamValue> {
  t: number
  v: T
  /** Courbe jusqu'à l'image-clé suivante. */
  ease?: Ease
}

/** Paramètre animé (interpolation linéaire entre images-clés triées). */
export interface Animated<T = ParamValue> {
  keyframes: Keyframe<T>[]
}

export type ParamSlot = ParamValue | Animated

/** Fichier d'un calque média : photo (RAW ou non) ou vidéo. */
/**
 * Fichier d'un calque média. `path` : chemin absolu (relatif dans un paquet
 * .pmp) ; `rel` : chemin relatif au .pmx, écrit à l'enregistrement, pour
 * retrouver un média déplacé avec son projet (document/relink.ts).
 */
export type MediaSource =
  | { kind: 'image'; path: string; rel?: string; raw: boolean; develop: DevelopParams }
  | {
      kind: 'video'
      path: string
      rel?: string
      info: VideoInfo
      /** Début dans le fichier (s) : instant de la vidéo au temps 0 du projet (0 si absent). */
      start?: number
    }

export interface LayerBase {
  id: string
  name: string
  visible: boolean
  /** 0..1, animable. */
  opacity: number | Animated<number>
  blend: BlendMode
  /** Référence vers project.masks. */
  maskId: string | null
  maskInvert: boolean
  /** Progression : l'effet passe progressivement de plein à nul (absent = aucune). */
  fade?: LayerFade | null
}

/**
 * Dégradé de progression d'un calque, combiné au masque. Points en
 * coordonnées normalisées (0..1), animables. Linéaire : effet plein en
 * `start`, nul en `end`. Radial : plein au centre `start`, nul à la distance
 * de `end`. `invert` échange les deux côtés.
 */
export interface LayerFade {
  kind: 'linear' | 'radial'
  start: Vec2 | Animated<Vec2>
  end: Vec2 | Animated<Vec2>
  invert: boolean
}

export interface EffectLayer extends LayerBase {
  kind: 'effect'
  /** Identifiant d'effet (= nom du dossier src/effects/<id>). */
  effectId: string
  params: Record<string, ParamSlot>
}

/** Groupe : ses enfants sont rendus sur l'entrée du groupe, puis le résultat
 *  est composité avec le mode / l'opacité / le masque du groupe. */
export interface GroupLayer extends LayerBase {
  kind: 'group'
  children: Layer[]
  collapsed: boolean
  /**
   * Isolé : le contenu est rendu sur fond transparent (ses effets ne touchent
   * que lui), puis posé sur ce qui est en dessous. Sinon (régions, anciens
   * projets) : le groupe laisse passer, ses effets voient tout le dessous.
   */
  isolate?: boolean
}

/**
 * Calque média : une photo ou une vidéo placée (position, échelle, rotation)
 * puis composée sur le résultat d'en dessous avec la fusion, l'opacité, le
 * masque et la progression du calque. Les effets au-dessus s'y appliquent.
 */
export interface MediaLayer extends LayerBase {
  kind: 'media'
  media: MediaSource
  placement: MediaPlacement
}

export type Layer = EffectLayer | GroupLayer | MediaLayer

export type MaskShape =
  | { type: 'rect'; x: number; y: number; w: number; h: number }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { type: 'polygon'; points: Vec2[] }

/** Masques : coordonnées normalisées (0..1), contour adouci en pixels image. */
export type Mask =
  | { id: string; name: string; kind: 'vector'; shapes: MaskShape[]; feather: number }
  | { id: string; name: string; kind: 'raster'; assetId: string }

/** Données raster (masques peints, déplacements de fluidité...). */
export interface RasterAsset {
  id: string
  kind: 'raster'
  width: number
  height: number
  channels: 1 | 2 | 4
  format: 'u8' | 'f16' | 'f32'
  /** Nom affiché (ex. fichier .cube d'une LUT). */
  name?: string
  /** Octets bruts encodés en base64. */
  data: string
}

export type Asset = RasterAsset

export interface Timeline {
  /** Secondes. */
  duration: number
  fps: number
  /**
   * Durée choisie à la création du projet : une vidéo placée ensuite est
   * coupée à cette durée (elle n'impose plus la sienne ; sa cadence oui).
   */
  fixed?: boolean
}

/** Placement du média sur le canevas (chaque valeur est animable). */
export interface MediaPlacement {
  /** Remplir : couvre tout le canevas (rogné). Ajuster : entier, fond autour. */
  fit: 'fill' | 'fit'
  /** Décalage du centre du média par rapport au centre du canevas, en pixels du canevas. */
  x: number | Animated<number>
  y: number | Animated<number>
  /** Multiplicateur appliqué après remplir / ajuster (1 = taille de base). */
  scale: number | Animated<number>
  /** Degrés, sens horaire. */
  rotation: number | Animated<number>
}

/**
 * Canevas à taille fixe (posts pour les réseaux sociaux) : les calques média y
 * sont placés, les effets s'appliquent à tout le canevas, l'export sort à sa
 * taille. Absent (null) : le canevas prend la taille du premier calque média.
 */
export interface Canvas {
  width: number
  height: number
  /** Fond sous les calques (hex sRGB). */
  background: string
  /** Préréglage d'origine (identifiant de CANVAS_PRESETS, ou 'custom'). */
  preset: string
  /** Résolution d'impression (format libre saisi en cm) : proposée à l'export. */
  dpi?: number
  /** Remplir / ajuster des médias placés ensuite. */
  fit: MediaPlacement['fit']
}

export interface Project {
  name: string
  /** Canevas fixe, ou null : taille du premier calque média. */
  canvas: Canvas | null
  /** Ordre de rendu : index 0 = appliqué en premier (bas de la pile). */
  layers: Layer[]
  masks: Record<string, Mask>
  assets: Record<string, Asset>
  timeline: Timeline
  /** Pistes son ajoutées (document/audio.ts) ; absent = aucune. */
  audio?: AudioClip[]
  /** Son de la vidéo principale : volume, fondus, muet ; absent = tel quel. */
  videoSound?: SoundSettings
}

export function emptyProject(): Project {
  return {
    name: 'Sans titre',
    canvas: null,
    layers: [],
    masks: {},
    assets: {},
    timeline: { duration: 5, fps: 30 },
  }
}
