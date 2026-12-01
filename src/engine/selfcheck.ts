// Vérification des shaders (mode dev) : compile chaque passe GPU de chaque
// effet dans un petit contexte WebGL à part, un effet à la fois quand le
// navigateur est inoccupé, puis libère le contexte. Une faute de GLSL se voit
// au lancement, sans avoir à ajouter l'effet. Aucun coût en version publiée
// (appelée seulement en dev) ni pendant le rendu.

import type { EffectDefinition } from '../effects/contract'
import { FULLSCREEN_VERT } from './gl'
import { buildEffectShader } from './prelude'

export interface ShaderProblem {
  effect: string
  pass: number
  log: string
}

const idle = () =>
  new Promise<void>((resolve) => {
    if (typeof requestIdleCallback === 'function') requestIdleCallback(() => resolve(), { timeout: 2000 })
    else setTimeout(resolve, 50)
  })

export async function checkShaders(effects: EffectDefinition[]): Promise<ShaderProblem[]> {
  const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(1, 1) : document.createElement('canvas')
  const gl = canvas.getContext('webgl2') as WebGL2RenderingContext | null
  if (!gl) return []
  const problems: ShaderProblem[] = []
  const compile = (type: number, src: string): string | null => {
    const sh = gl.createShader(type)!
    gl.shaderSource(sh, src)
    gl.compileShader(sh)
    const ok = gl.getShaderParameter(sh, gl.COMPILE_STATUS) as boolean
    const log = ok ? null : (gl.getShaderInfoLog(sh) ?? 'erreur inconnue')
    gl.deleteShader(sh)
    return log
  }
  try {
    for (const def of effects) {
      await idle()
      def.passes.forEach((pass, i) => {
        if (!('frag' in pass) || typeof pass.frag !== 'string') return
        const log = compile(gl.FRAGMENT_SHADER, buildEffectShader(def.params, pass.frag))
        if (log) problems.push({ effect: def.id, pass: i, log })
      })
    }
    const vertLog = compile(gl.VERTEX_SHADER, FULLSCREEN_VERT)
    if (vertLog) problems.push({ effect: '(vertex)', pass: 0, log: vertLog })
  } finally {
    gl.getExtension('WEBGL_lose_context')?.loseContext()
  }
  return problems
}
