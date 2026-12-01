// CONTRAT DES EFFETS — seul fichier (avec src/lib et src/shaderlib) qu'un
// effet a le droit d'importer. Voir CONTRIBUTING_EFFECTS.md.
//
// Un effet = un dossier src/effects/<id>/ dont index.ts exporte par défaut un
// EffectDefinition. Il est découvert automatiquement (import.meta.glob).

import type { ParamSchemaMap, ParamValue } from '../document/params'

export type {
  ParamSchema,
  ParamSchemaMap,
  ParamValue,
  NumberParam,
  BoolParam,
  EnumParam,
  ColorParam,
  PaletteParam,
  GradientParam,
  GradientStop,
  PointParam,
  PointsParam,
  AssetParam,
  TextParam,
  JsonParam,
  Vec2,
} from '../document/params'

/** Valeurs des paramètres résolues au temps courant (animation appliquée, défauts complétés). */
export type ResolvedParams = Record<string, ParamValue>

/** Contexte d'exécution d'une passe. Tailles en pixels. */
export interface PassContext {
  /** Taille de la cible de cette passe. */
  width: number
  height: number
  /** Taille de l'entrée du calque (= taille de rendu courante). */
  inputWidth: number
  inputHeight: number
  /** Taille de l'image source en pleine résolution. */
  imageWidth: number
  imageHeight: number
  /** inputWidth / imageWidth : < 1 en aperçu, 1 à l'export. Multipliez vos
   *  tailles exprimées en pixels image par ce facteur. */
  pxScale: number
  /** Temps en secondes et numéro de trame. */
  time: number
  frame: number
  fps: number
  /** Durée de la timeline (s) : longueur d'une boucle par défaut. */
  duration: number
  /** Indice d'itération pour une passe répétée (0..repeat-1). */
  iteration: number
  /** true pendant un export pleine résolution. */
  exporting: boolean
  /** Identifiant du calque rendu (état propre à un calque côté Rust, ex. suivi en direct). */
  layerId?: string
}

/**
 * Entrées échantillonnables par une passe :
 * - 'input'    : entrée du calque (rendu de tout ce qui est en dessous)
 * - 'previous' : sortie de la passe précédente (= input pour la 1re passe)
 * - 'source'   : premier calque média (le plus bas) placé sur le fond, sans effet
 * - 'mask'     : masque du calque (canal r, blanc si aucun)
 * - `pass:<id>`    : sortie d'une passe antérieure nommée
 * - `texture:<nom>`: texture fournie par `textures` (voir TextureResource)
 * - `asset:<param>`: asset raster référencé par un paramètre de type 'asset'
 */
export type PassInputRef = 'input' | 'previous' | 'source' | 'mask' | `pass:${string}` | `texture:${string}` | `asset:${string}`

export type UniformValue = number | boolean | number[] | Float32Array | Int32Array

export interface GpuPass {
  kind?: 'gpu'
  /** Nom de la passe, pour `pass:<id>`. */
  id?: string
  /**
   * Shader fragment GLSL ES 3.00, SANS `#version` ni `precision` : le moteur
   * ajoute un prélude qui déclare
   *   in vec2 v_uv;            // (0,0) = haut-gauche de l'image
   *   out vec4 outColor;       // RGBA linéaire, alpha non prémultiplié
   *   uniform sampler2D u_input, u_previous, u_source, u_mask;
   *   uniform vec2 u_resolution, u_texel, u_inputSize, u_imageSize;
   *   uniform float u_pxScale, u_time; uniform int u_frame, u_iteration;
   * + un uniform par paramètre (voir CONTRIBUTING_EFFECTS.md) et la
   * bibliothèque de src/shaderlib (luma, oklab, hash...).
   */
  frag: string
  /** Uniforms supplémentaires ou calculés, ajoutés aux uniforms automatiques. */
  uniforms?: (p: ResolvedParams, ctx: PassContext) => Record<string, UniformValue>
  /** Samplers supplémentaires : nom de l'uniform (déclaré par vous) → entrée. */
  inputs?: Record<string, PassInputRef>
  /** Taille de sortie : facteur de la taille d'entrée, ou fonction. Défaut 1. */
  size?: number | ((p: ResolvedParams, ctx: PassContext) => [number, number])
  /** Exécute la passe N fois en ping-pong (u_iteration = 0..N-1, `previous` avance). */
  repeat?: number | ((p: ResolvedParams, ctx: PassContext) => number)
  /** Précision de la cible. Défaut 'rgba16f'. */
  format?: 'rgba16f' | 'rgba32f'
  /** Filtrage quand cette sortie est échantillonnée. Défaut 'linear'. */
  filter?: 'linear' | 'nearest'
  /** Désactive la passe selon les réglages (la sortie précédente passe telle quelle). */
  enabled?: (p: ResolvedParams, ctx: PassContext) => boolean
}

/**
 * Passe CPU : lit son entrée (par défaut 'previous'), l'envoie à une opération
 * Rust enregistrée dans src-tauri/src/cpu/ops/, et réinjecte le résultat. Le
 * résultat est mis en cache tant que l'entrée et `args` ne changent pas.
 * Asynchrone : en aperçu, l'entrée est affichée telle quelle pendant le calcul.
 */
export interface CpuPass {
  kind: 'cpu'
  id?: string
  /** Identifiant de l'opération Rust (`CpuOp::id`). */
  op: string
  /** Arguments JSON passés à l'opération. */
  args?: (p: ResolvedParams, ctx: PassContext) => unknown
  input?: PassInputRef
  /** Désactive la passe selon les réglages : aucun aller-retour vers Rust. */
  enabled?: (p: ResolvedParams, ctx: PassContext) => boolean
}

export type EffectPass = GpuPass | CpuPass

export type TextureFormat = 'r8' | 'rg8' | 'rgba8' | 'r16f' | 'rg16f' | 'rgba16f' | 'r32f' | 'rg32f' | 'rgba32f'

/** Données de texture fournies par un effet (LUT, motif de tramage, SDF...). */
export interface TextureData {
  width: number
  height: number
  /** > 0 → texture 3D (déclarez `uniform highp sampler3D ...`). */
  depth?: number
  format: TextureFormat
  /** Uint8Array pour *8, Uint16Array (bits f16) ou Float32Array pour *16f, Float32Array pour *32f. */
  data: ArrayBufferView
  filter?: 'nearest' | 'linear'
  wrap?: 'clamp' | 'repeat' | 'mirror'
  mipmaps?: boolean
}

/** Contexte des textures : tailles de l'image et du rendu, temps (sans la cible d'une passe). */
export type TextureContext = Omit<PassContext, 'width' | 'height' | 'iteration'>

export interface TextureResource {
  /** Clé de cache : la texture est reconstruite quand elle change. Incluez-y ce que vous lisez de `ctx`. */
  key: (p: ResolvedParams, ctx: TextureContext) => string
  /**
   * Peut être asynchrone : pendant le calcul, l'aperçu garde la version
   * précédente (noir la toute première fois) ; l'export attend.
   */
  build: (p: ResolvedParams, ctx: TextureContext) => TextureData | Promise<TextureData>
}

/**
 * Analyse d'une vidéo entière, lancée par le bouton « Analyser » du panneau du
 * calque (calcul système, src-tauri/src/analysis.rs, mis en cache). Le
 * résultat (AnalysisInfo) est écrit dans le paramètre `json` nommé `param` ;
 * l'effet le lit dans ses passes (ex. `args` d'une passe CPU).
 */
export interface EffectAnalysis {
  /** 'tracking' : points suivis image par image, coupures de plan. */
  kind: 'tracking'
  /** Paramètre `json` qui reçoit le résultat (null tant qu'il n'y a pas d'analyse). */
  param: string
}

/** Résultat d'une analyse, stocké dans le paramètre de l'effet. */
export interface AnalysisInfo {
  kind: string
  /** Fichier du résultat (cache de l'app). */
  file: string
  /** Fichier source analysé (vidéo, ou photo / vidéo sous des calques). */
  source: string
  /**
   * Analyse de l'image rendue sous le calque : clé de ce rendu (calques en
   * dessous, canevas, source). Absent : la vidéo seule a été analysée.
   */
  input?: string
  frames: number
  fps: number
  width: number
  height: number
  shots: number
  points: number
}

export interface EffectDefinition {
  /** Doit être égal au nom du dossier. kebab-case. */
  id: string
  /** Nom affiché (français). */
  name: string
  /** Catégorie du menu « Ajouter un effet » : 'Couleur', 'Tramage', 'Déformation'... */
  category: string
  description?: string
  /** Paramètres, dans l'ordre d'affichage. */
  params: ParamSchemaMap
  /** Passes exécutées dans l'ordre ; la sortie de la dernière est le résultat de l'effet. */
  passes: EffectPass[]
  /** Textures construites côté JS, référencées par `texture:<nom>`. */
  textures?: Record<string, TextureResource>
  /** Visible seulement en mode dev (démos, tests). */
  devOnly?: boolean
  /** Analyse vidéo proposée dans le panneau du calque. */
  analysis?: EffectAnalysis
}

/** Aide au typage : `export default defineEffect({ ... })`. */
export function defineEffect(def: EffectDefinition): EffectDefinition {
  return def
}
