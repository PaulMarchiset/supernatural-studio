import { describe, expect, it } from 'vitest'

import { createDialogs } from './dialogs'

describe('questions dans l’app', () => {
  it('une à la fois, dans l’ordre, chacune avec sa réponse', async () => {
    const d = createDialogs()
    const a = d.confirm({ title: 'A', message: 'a ?', ok: 'Oui', cancel: 'Non' })
    const b = d.choose({ title: 'B', message: 'b ?', yes: 'Enregistrer', no: 'Quitter', cancel: 'Annuler' })
    expect(d.current()?.title).toBe('A')
    d.answer('ok')
    expect(await a).toBe(true)
    expect(d.current()?.title).toBe('B')
    expect(d.current()?.buttons.map((x) => x.value)).toEqual(['cancel', 'no', 'yes'])
    d.answer(d.current()!.cancel)
    expect(await b).toBe('cancel')
    expect(d.current()).toBeNull()
  })
})
