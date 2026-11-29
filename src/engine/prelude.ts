// Assemblage des shaders d'effets : prélude standard + uniforms déduits du
// schéma des paramètres + bibliothèque GLSL. Et conversion des valeurs.

import { hexToLinear } from '../lib/color'
import type { ParamSchemaMap, ParamValue, Vec2 } from '../document/params'
import { GLSL_STDLIB } from '../shaderlib'

export const STD_UNIFORMS = /* glsl */ `
uniform sampler2D u_input;
uniform sampler2D u_previous;
uniform sampler2D u_source;
uniform sampler2D u_mask;
uniform vec2 u_resolution;
uniform vec2 u_texel;
uniform vec2 u_inputSize;
uniform vec2 u_imageSize;
uniform float u_pxScale;
uniform float u_time;
uniform int u_frame;
uniform int u_iteration;
`

const DEFAULT_MAX_POINTS = 8
const DEFAULT_MAX_PALETTE = 16

const IDENT = /^[A-Za-z][A-Za-z0-9]*$/

/** Déclarations GLSL des uniforms de paramètres. */
export function paramDeclarations(schema: ParamSchemaMap): string {
  const lines: string[] = []
  for (const [key, s] of Object.entries(schema)) {
    if (!IDENT.test(key)) throw new Error(`Nom de paramètre invalide pour GLSL : "${key}" (lettres et chiffres uniquement)`)
    const u = `u_${key}`
    switch (s.type) {
      case 'number':
        lines.push(`uniform float ${u};`)
        break
      case 'int':
      case 'enum':
        lines.push(`uniform int ${u};`)
        break
      case 'bool':
        lines.push(`uniform bool ${u};`)
        break
      case 'color':
        lines.push(`uniform vec3 ${u};`)
        break
      case 'point':
        lines.push(`uniform vec2 ${u};`)
        break
      case 'points':
        lines.push(`uniform vec2 ${u}[${s.maxItems ?? DEFAULT_MAX_POINTS}];`, `uniform int ${u}Count;`)
        break
      case 'palette':
        lines.push(`uniform vec3 ${u}[${s.maxItems ?? DEFAULT_MAX_PALETTE}];`, `uniform int ${u}Count;`)
        break
      case 'gradient':
      case 'curve':
        lines.push(`uniform sampler2D ${u};`)
        break
      case 'asset':
        lines.push(`uniform sampler2D ${u};`, `uniform vec2 ${u}Size;`)
        break
      default:
        break
    }
  }
  return lines.join('\n')
}

export function buildEffectShader(schema: ParamSchemaMap, frag: string): string {
  return [
    '#version 300 es',
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2D;',
    'precision highp sampler3D;',
    'in vec2 v_uv;',
    'out vec4 outColor;',
    STD_UNIFORMS,
    paramDeclarations(schema),
    GLSL_STDLIB,
    '#line 1',
    frag,
  ].join('\n')
}

/** Valeurs d'uniforms (hors samplers) pour les paramètres résolus. */
export function paramUniforms(schema: ParamSchemaMap, values: Record<string, ParamValue>): Record<string, number | boolean | number[]> {
  const out: Record<string, number | boolean | number[]> = {}
  for (const [key, s] of Object.entries(schema)) {
    const v = values[key]
    const u = `u_${key}`
    switch (s.type) {
      case 'number':
      case 'int':
        out[u] = Number(v)
        break
      case 'bool':
        out[u] = Boolean(v)
        break
      case 'enum':
        out[u] = Math.max(0, s.options.findIndex((o) => o.value === v))
        break
      case 'color':
        out[u] = hexToLinear(String(v))
        break
      case 'point':
        out[u] = [...((v as Vec2) ?? s.default)]
        break
      case 'points': {
        const max = s.maxItems ?? DEFAULT_MAX_POINTS
        const pts = ((v as Vec2[]) ?? []).slice(0, max)
        const flat = new Array(max * 2).fill(0)
        pts.forEach((p, i) => ((flat[i * 2] = p[0]), (flat[i * 2 + 1] = p[1])))
        out[u] = flat
        out[`${u}Count`] = pts.length
        break
      }
      case 'palette': {
        const max = s.maxItems ?? DEFAULT_MAX_PALETTE
        const cols = ((v as string[]) ?? []).slice(0, max)
        const flat = new Array(max * 3).fill(0)
        cols.forEach((c, i) => flat.splice(i * 3, 3, ...hexToLinear(c)))
        out[u] = flat
        out[`${u}Count`] = cols.length
        break
      }
      default:
        break
    }
  }
  return out
}
