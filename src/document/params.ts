// Langage de schéma des paramètres, partagé par les effets, les outils et
// l'UI (qui génère les panneaux à partir de ces schémas). Pur TypeScript.

export type Vec2 = [number, number]

export interface GradientStop {
  /** Position 0..1. */
  pos: number
  /** Hex sRGB. */
  color: string
}

interface ParamBase {
  /** Libellé affiché (en français). */
  label: string
  /** Regroupe les champs sous un intertitre. */
  group?: string
  /** Aide en infobulle. */
  help?: string
  /** Masqué de l'UI générée (données gérées par un outil). */
  hidden?: boolean
  /** N'affiche le champ que si un autre paramètre a une valeur donnée. */
  visibleIf?: { param: string; equals: unknown | unknown[] }
}

export interface NumberParam extends ParamBase {
  type: 'number' | 'int'
  default: number
  min: number
  max: number
  step?: number
  /** Unité affichée : 'px' (pixels de l'image pleine résolution), '%', '°', 'IL'... */
  unit?: string
  /** Courbe du curseur : 'log' pour les échelles (taille, fréquence). */
  scale?: 'linear' | 'log'
  animatable?: boolean
}

export interface BoolParam extends ParamBase {
  type: 'bool'
  default: boolean
  animatable?: boolean
}

export interface EnumParam extends ParamBase {
  type: 'enum'
  default: string
  options: { value: string; label: string }[]
  /** Animable en escalier : le choix change à chaque image-clé. */
  animatable?: boolean
}

export interface ColorParam extends ParamBase {
  type: 'color'
  /** Hex sRGB. Le shader reçoit un vec3 linéaire. */
  default: string
  animatable?: boolean
}

export interface PaletteParam extends ParamBase {
  type: 'palette'
  /** Couleurs hex sRGB, éditées en OKLCh. */
  default: string[]
  minItems?: number
  /** Taille du tableau uniforme côté shader (défaut 16). */
  maxItems?: number
}

export interface GradientParam extends ParamBase {
  type: 'gradient'
  default: GradientStop[]
}

/**
 * Courbe de tons : points de contrôle dans le carré 0..1 (spline monotone,
 * document/curve.ts). Le shader reçoit une table de 256 valeurs.
 */
export interface CurveParam extends ParamBase {
  type: 'curve'
  default: Vec2[]
}

export interface PointParam extends ParamBase {
  type: 'point'
  /** Coordonnées normalisées de l'image, (0,0) = haut-gauche, (1,1) = bas-droite. */
  default: Vec2
  animatable?: boolean
}

export interface PointsParam extends ParamBase {
  type: 'points'
  default: Vec2[]
  /** Taille du tableau uniforme côté shader (défaut 8). */
  maxItems?: number
  /** Interpolé point par point si le nombre de points est le même aux deux images-clés. */
  animatable?: boolean
}

export interface AssetParam extends ParamBase {
  type: 'asset'
  /** Référence vers project.assets (texture raster : déplacement, masque peint...). */
  default: string | null
  /** Bouton d'import dans le panneau : 'cube' = LUT 3D .cube (document/lut.ts). */
  import?: 'cube'
}

export interface TextParam extends ParamBase {
  type: 'text'
  default: string
  multiline?: boolean
  /** Nom de police : champ avec recherche parmi les polices installées. */
  font?: boolean
  /** Animable en escalier : le texte change à chaque image-clé. */
  animatable?: boolean
}

export interface JsonParam extends ParamBase {
  type: 'json'
  /** Données libres sérialisables (ex. traits de pinceau). Pas de champ d'UI. */
  default: unknown
}

export type ParamSchema =
  | NumberParam
  | BoolParam
  | EnumParam
  | ColorParam
  | PaletteParam
  | GradientParam
  | CurveParam
  | PointParam
  | PointsParam
  | AssetParam
  | TextParam
  | JsonParam

export type ParamType = ParamSchema['type']

/** L'ordre des clés est l'ordre d'affichage. */
export type ParamSchemaMap = Record<string, ParamSchema>

/** Valeur statique d'un paramètre (selon son type). */
export type ParamValue = number | boolean | string | string[] | GradientStop[] | Vec2 | Vec2[] | null | unknown

export function isAnimatableSchema(s: ParamSchema): boolean {
  return 'animatable' in s && s.animatable === true
}

export function defaultParams(schema: ParamSchemaMap): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {}
  for (const [k, s] of Object.entries(schema)) out[k] = structuredClone(s.default)
  return out
}

export function isParamVisible(schema: ParamSchemaMap, key: string, values: Record<string, unknown>): boolean {
  const s = schema[key]
  if (!s || s.hidden) return false
  if (!s.visibleIf) return true
  const v = values[s.visibleIf.param]
  const eq = s.visibleIf.equals
  return Array.isArray(eq) ? eq.includes(v) : v === eq
}
