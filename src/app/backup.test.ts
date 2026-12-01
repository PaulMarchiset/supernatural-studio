import { describe, expect, it } from 'vitest'

import { makeBackup, parseBackup } from './backup'

describe('copies de secours', () => {
  it('aller-retour', () => {
    const b = parseBackup(makeBackup('Affiche', 'C:\\p\\a.pmx', '{"version":3}', 42))
    expect(b).toEqual({ v: 1, savedAt: 42, name: 'Affiche', path: 'C:\\p\\a.pmx', project: '{"version":3}' })
    expect(parseBackup(makeBackup('', null, '{}'))?.name).toBe('sans titre')
    expect(parseBackup(makeBackup('x', null, '{}'))?.path).toBeNull()
  })

  it('copie illisible ou d’un autre format : ignorée', () => {
    expect(parseBackup('pas du json')).toBeNull()
    expect(parseBackup('null')).toBeNull()
    expect(parseBackup('{"v":2,"project":"{}"}')).toBeNull()
    expect(parseBackup('{"v":1}')).toBeNull()
  })
})
