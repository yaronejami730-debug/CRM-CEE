import { describe, expect, it } from 'vitest'
import { relanceAdresseDue, smsAdresse } from './adresse-client'
const p = (iso: string) => new Date(`${iso}+01:00`)
describe('relance adresse d’intervention', () => {
  const rdv = p('2026-12-05T10:00:00')
  it('rien avant 48 h, puis 1, 2, 3 aux seuils', () => {
    expect(relanceAdresseDue({ rdv, now: p('2026-12-03T09:00:00'), n: 0, dernier: null })).toBeNull()
    expect(relanceAdresseDue({ rdv, now: p('2026-12-03T11:00:00'), n: 0, dernier: null })).toBe(1)
    expect(relanceAdresseDue({ rdv, now: p('2026-12-04T11:00:00'), n: 1, dernier: p('2026-12-03T11:00:00') })).toBe(2)
    expect(relanceAdresseDue({ rdv, now: p('2026-12-05T08:00:00'), n: 2, dernier: p('2026-12-04T11:00:00') })).toBe(3)
  })
  it('jamais la nuit ni le soir, pas de rafale', () => {
    expect(relanceAdresseDue({ rdv, now: p('2026-12-03T21:00:00'), n: 0, dernier: null })).toBeNull()
    expect(relanceAdresseDue({ rdv, now: p('2026-12-04T11:00:00'), n: 0, dernier: null })).toBe(2)   // seuil 48 h manqué : on envoie le n° 2, pas les deux
    expect(relanceAdresseDue({ rdv, now: p('2026-12-04T12:00:00'), n: 2, dernier: p('2026-12-04T11:00:00') })).toBeNull()
  })
  it('message gentil avec le lien', () => {
    expect(smsAdresse({ prenom: 'Jérémy', quand: 'jeudi 3 décembre à 15 h 00', lien: 'https://x/c/t?adresse=1', n: 1 })).toContain('Il nous manque l\'adresse où intervenir')
  })
})
