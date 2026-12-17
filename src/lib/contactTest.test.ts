import { describe, expect, it } from 'vitest'
import { isTestContact } from './contactTest'

describe('contact de test (seul contact qui peut être envoyé plusieurs fois)', () => {
  it('reconnaît le numéro de test sous toutes ses formes', () => {
    for (const t of ['0783259157', '07 83 25 91 57', '+33 7 83 25 91 57', '0033783259157']) expect(isTestContact(t, '')).toBe(true)
  })
  it('reconnaît les e-mails yaronejami…', () => {
    for (const e of ['yaronejami26@gmail.com', 'yaronejami730@gmail.com', 'YaroneJami730@gmail.com', 'yaron.jami@x.fr']) expect(isTestContact('0611223344', e)).toBe(true)
  })
  it('bloque tout le reste', () => {
    expect(isTestContact('0611223344', 'client@gmail.com')).toBe(false)
    expect(isTestContact('0783259158', '')).toBe(false)
    expect(isTestContact('0611223344', 'jean.yaronejami@x.fr')).toBe(false)
  })
})
