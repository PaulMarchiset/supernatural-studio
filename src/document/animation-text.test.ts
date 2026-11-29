import { describe, expect, it } from 'vitest'

import { resolveParams, setKeyframe } from './animation'
import type { ParamSchemaMap } from './params'
import type { ParamSlot } from './types'

describe('texte et choix animés', () => {
  const schema: ParamSchemaMap = {
    texte: { type: 'text', label: 'Texte', default: 'A', animatable: true },
    forme: {
      type: 'enum',
      label: 'Forme',
      default: 'cercle',
      animatable: true,
      options: [
        { value: 'cercle', label: 'Cercle' },
        { value: 'glyphe', label: 'Glyphe' },
      ],
    },
  }

  it('la lettre change exactement à chaque image-clé (escalier)', () => {
    let texte: ParamSlot = 'A'
    texte = setKeyframe(texte, 0, 'A')
    texte = setKeyframe(texte, 1, 'B')
    texte = setKeyframe(texte, 2, 'C')
    const at = (t: number) => resolveParams({ texte, forme: setKeyframe(setKeyframe('cercle', 0, 'cercle'), 1.5, 'glyphe') }, schema, t)
    expect(at(0).texte).toBe('A')
    expect(at(0.99).texte).toBe('A')
    expect(at(1).texte).toBe('B')
    expect(at(1.7).texte).toBe('B')
    expect(at(5).texte).toBe('C')
    expect(at(1.4).forme).toBe('cercle')
    expect(at(1.5).forme).toBe('glyphe')
  })
})
