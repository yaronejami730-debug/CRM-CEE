import { describe, expect, it } from 'vitest'
import { declencheur, mailAnnonce, momentAnnonce, smsAnnonce } from '../../supabase/functions/_shared/annonce-rdv'

describe('annonce du rendez-vous au client', () => {
  it('matin → la veille 18 h ; après-midi → le jour même 9 h', () => {
    expect(momentAnnonce('10:00')).toBe('veille')
    expect(momentAnnonce('14:00')).toBe('jour')
    expect(declencheur('2026-12-01', '10:00')).toEqual({ date: '2026-11-30', heure: '18:00' })
    expect(declencheur('2026-11-27', '14:00')).toEqual({ date: '2026-11-27', heure: '09:00' })
  })
  it('textes', () => {
    expect(smsAnnonce({ prenom: 'Julie', heure: '10:00' })).toContain('demain matin')
    expect(smsAnnonce({ prenom: 'Julie', heure: '17:00' })).toContain("prévue aujourd'hui")
    expect(mailAnnonce({ baseUrl: 'https://x.fr', prenom: 'Julie', heure: '17:00' }).subject).toBe('Eco Habitat : votre intervention est prévue aujourd’hui')
  })
})

import { quandRdv, smsConfirmation } from '../../supabase/functions/_shared/annonce-rdv'
describe('confirmation du rendez-vous', () => {
  it('date en clair et adresse', () => {
    expect(quandRdv('2026-11-27', '10:00')).toBe('vendredi 27 novembre à 10 h')
    expect(quandRdv('2026-11-27', '14:30')).toBe('vendredi 27 novembre à 14 h 30')
    expect(smsConfirmation({ prenom: 'Julie', date: '2026-11-27', heure: '10:00', adresse: '40 avenue Lamartine, 95550 Bessancourt' })).toContain('Adresse : 40 avenue Lamartine')
  })
})
