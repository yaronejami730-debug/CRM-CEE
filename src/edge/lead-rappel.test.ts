import { describe, expect, it } from 'vitest'
import { parseRequete, verifierRappelLead } from '../../supabase/functions/saisie-dossier/lib'
import { quandRappel, raccourcis } from '../saisie/RappelLead'

describe('lead « À rappeler » avec date et heure', () => {
  const now = Date.parse('2026-12-02T15:00:00Z')
  it('date de rappel : future, 90 jours au plus', () => {
    expect(verifierRappelLead('2026-12-03T09:00:00Z', now)).toEqual({ ok: true, iso: '2026-12-03T09:00:00.000Z' })
    expect(verifierRappelLead('2026-12-01T09:00:00Z', now).ok).toBe(false)
    expect(verifierRappelLead('2027-06-01T09:00:00Z', now).ok).toBe(false)
    expect(verifierRappelLead(undefined, now).ok).toBe(false)
  })
  it('« À rappeler » exige la date ; les autres statuts non', () => {
    const base = { action: 'lead', token: 't'.repeat(40), session: 's'.repeat(40), id: '11111111-1111-4111-8111-111111111111', quoi: 'etat' }
    expect(parseRequete(JSON.stringify({ ...base, etat: 'rappeler' })).ok).toBe(false)
    const r = parseRequete(JSON.stringify({ ...base, etat: 'rappeler', rappel: new Date(Date.now() + 3600_000).toISOString() }))
    expect(r.ok && r.req.action === 'lead' && r.req.rappel).toBeTruthy()
    expect(parseRequete(JSON.stringify({ ...base, etat: 'reflechit' })).ok).toBe(true)
  })
  it('affichage et raccourcis', () => {
    const n = new Date(2026, 11, 2, 15, 7)
    expect(quandRappel(new Date(2026, 11, 2, 17, 30).toISOString(), n)).toBe('Aujourd’hui 17 h 30')
    expect(quandRappel(new Date(2026, 11, 3, 10, 0).toISOString(), n)).toBe('Demain 10 h 00')
    expect(raccourcis(n).map((r) => r.nom)).toEqual(['Dans 1 h', 'Ce soir 18 h', 'Demain 10 h', 'Demain 14 h'])
    expect(raccourcis(n)[0]!.quand.getMinutes()).toBe(15)
  })
})
