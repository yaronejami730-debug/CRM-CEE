import { describe, expect, it } from 'vitest'
import { avantCeMatin, debutAttente, fenetre, prochain8h, rappelleLeSoir } from './horaires-leads'

// heures de Paris en décembre = UTC+1
const p = (iso: string) => new Date(`${iso}+01:00`)
describe('horaires des relances de leads', () => {
  it('jour, soirée, nuit', () => {
    expect(fenetre(p('2026-12-02T09:00:00'))).toBe('jour')
    expect(fenetre(p('2026-12-02T19:59:00'))).toBe('jour')
    expect(fenetre(p('2026-12-02T20:30:00'))).toBe('soiree')
    expect(fenetre(p('2026-12-02T22:00:00'))).toBe('nuit')
    expect(fenetre(p('2026-12-03T07:59:00'))).toBe('nuit')
  })
  it('un lead de la nuit compte son attente à partir de 8 h', () => {
    expect(prochain8h(p('2026-12-02T23:10:00')).toISOString()).toBe(p('2026-12-03T08:00:00').toISOString())
    expect(debutAttente(p('2026-12-03T06:30:00')).toISOString()).toBe(p('2026-12-03T08:00:00').toISOString())
    expect(debutAttente(p('2026-12-03T10:00:00')).toISOString()).toBe(p('2026-12-03T10:00:00').toISOString())
  })
  it('lead d’hier soir reconnu le matin', () => {
    expect(avantCeMatin(p('2026-12-02T21:00:00'), p('2026-12-03T08:10:00'))).toBe(true)
    expect(avantCeMatin(p('2026-12-03T08:05:00'), p('2026-12-03T08:10:00'))).toBe(false)
  })
  it('habitude de rappeler le soir', () => {
    const soir = (ouvert: boolean) => ({ created_at: p('2026-11-20T20:30:00').toISOString(), ouvert_at: ouvert ? p('2026-11-20T20:50:00').toISOString() : null })
    expect(rappelleLeSoir([soir(true)]).oui).toBe(true)   // trop peu d'historique : on prévient
    expect(rappelleLeSoir([soir(true), soir(true), soir(false)]).oui).toBe(true)
    expect(rappelleLeSoir([soir(false), soir(false), soir(false), soir(true)]).oui).toBe(false)
  })
})
