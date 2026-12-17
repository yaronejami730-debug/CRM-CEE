import { describe, expect, it } from 'vitest'
import { addDays, heureCourte, isoDay, planDuJour, statutTech, termine } from './day'
import { mapsUrl, wazeUrl } from './links'
import type { Dossier } from '../dossiers/types'

const d = (o: Partial<Dossier>): Dossier => ({ id: o.plaque ?? 'x', plaque: 'AA-111-AA', statut: 'Avant pose', sent_to_tech_at: '2026-10-19T08:00:00Z', date_intervention: '2026-10-20', ...o }) as Dossier
const TODAY = '2026-10-20'

describe('Mes interventions : planning du jour', () => {
  it('jours : format local et calcul de la veille / du lendemain, passage de mois compris', () => {
    expect(isoDay(new Date(2026, 9, 5))).toBe('2026-10-05')
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01'); expect(addDays('2026-01-01', -1)).toBe('2025-12-31')
  })
  it('heure : « 08:30:00 » devient « 08:30 », absente = null', () => {
    expect(heureCourte('08:30:00')).toBe('08:30'); expect(heureCourte(null)).toBeNull(); expect(heureCourte('n/a')).toBeNull()
  })
  it('une plaque = une intervention ; triées par heure, puis par créneau ; sans heure ni créneau en dernier', () => {
    const rows = [d({ plaque: 'C', creneau: 'Après-midi' }), d({ plaque: 'D' }), d({ plaque: 'B', heure_intervention: '14:00:00' }), d({ plaque: 'A', heure_intervention: '08:00:00' }), d({ plaque: 'E', creneau: 'Matin' })]
    expect(planDuJour(rows, TODAY, TODAY).jour.map((x) => x.plaque)).toEqual(['A', 'B', 'E', 'C', 'D'])
  })
  it('seuls les dossiers envoyés au technicien apparaissent', () => {
    const p = planDuJour([d({ plaque: 'A' }), d({ plaque: 'B', sent_to_tech_at: null })], TODAY, TODAY)
    expect(p.jour.map((x) => x.plaque)).toEqual(['A'])
  })
  it('retards : jours passés non terminés, affichés le jour même seulement ; un dossier terminé n\'y est plus', () => {
    const rows = [d({ plaque: 'R1', date_intervention: '2026-10-18' }), d({ plaque: 'R2', date_intervention: '2026-10-19', tech_done_at: 'x' }), d({ plaque: 'R3', date_intervention: '2026-10-17', statut_technicien: 'Posé' })]
    expect(planDuJour(rows, TODAY, TODAY).retards.map((x) => x.plaque)).toEqual(['R1'])
    expect(planDuJour(rows, '2026-10-21', TODAY).retards).toEqual([])
  })
  it('sans date : envoyé mais pas planifié', () => {
    expect(planDuJour([d({ plaque: 'S', date_intervention: null })], TODAY, TODAY).sansDate.map((x) => x.plaque)).toEqual(['S'])
  })
  it('le technicien voit son statut simplifié, jamais le statut brut', () => {
    expect(statutTech(d({ statut: 'Facturé' }))).toBe('Posé')
    expect(statutTech(d({ statut: 'Garantie vérifiée' }))).toBe('Ouvert')
    expect(statutTech(d({ statut_technicien: 'Pendant pose' }))).toBe('Pendant pose')
    expect(termine(d({ statut: 'Payé' }))).toBe(true); expect(termine(d({ statut: 'Après pose' }))).toBe(false)
  })
})

describe('liens vers l\'adresse', () => {
  it('itinéraire et Waze, adresse encodée', () => {
    expect(mapsUrl('12 rue de la Paix, 75002 Paris')).toBe('https://www.google.com/maps/dir/?api=1&destination=12%20rue%20de%20la%20Paix%2C%2075002%20Paris&travelmode=driving')
    expect(wazeUrl('12 rue de la Paix')).toBe('https://waze.com/ul?q=12%20rue%20de%20la%20Paix&navigate=yes')
  })
  it('adresse vide : pas de lien ; caractères spéciaux neutralisés', () => {
    expect(mapsUrl('  ')).toBeNull(); expect(wazeUrl(null)).toBeNull()
    expect(mapsUrl('a&b=c#d')).toContain('a%26b%3Dc%23d')
  })
})
