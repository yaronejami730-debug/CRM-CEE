import { describe, expect, it } from 'vitest'
import { computeMetrics } from './metrics'
import type { Dossier } from '../dossiers/types'

const NOW = new Date('2026-10-30T12:00:00Z')
const ago = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()
let k = 0
const dos = (o: Partial<Dossier>): Dossier => ({
  id: `d${++k}`, numero: `D-${k}`, statut: 'Nouveau', statut_change_at: ago(1), plaque: 'AA-111-AA', equipements: {}, assureur: 'AXA',
  date_sinistre: null, date_declaration: null, franchise: 100, montant_vitrage: 400, montant_pose: 100, montant_calibrage: null, montant_accessoires: null,
  total_assureur: null, ...o } as unknown as Dossier)

describe('tableau de bord', () => {
  it('compte les dossiers par statut', () => {
    const m = computeMetrics([dos({}), dos({}), dos({ statut: 'Posé' }), dos({ statut: 'Clos' })], {}, NOW)
    expect(m.byStatut['Nouveau']).toBe(2); expect(m.byStatut['Posé']).toBe(1); expect(m.byStatut['Clos']).toBe(1); expect(m.actifs).toBe(3)
  })
  it('encours = factures envoyées non payées, par compagnie, avec ancienneté', () => {
    // chaque dossier : (400 + 100) TTC − 100 de franchise = 400 € dus par l'assureur
    const a = dos({ statut: 'Facturé' }), b = dos({ statut: 'Facturé', assureur: 'MAIF' }), c = dos({ statut: 'Payé' }), e = dos({ statut: 'Facturé' })
    const m = computeMetrics([a, b, c, e], { [a.id]: ago(10), [b.id]: ago(40), [c.id]: ago(50), [e.id]: ago(3) }, NOW)
    expect(m.encoursTotal).toBe(1200) // le dossier payé n'est pas compté
    expect(m.encours.map((x) => [x.assureur, x.total])).toEqual([['AXA', 800], ['MAIF', 400]])
    expect(m.encours[0].items.map((x) => x.days)).toEqual([10, 3]) // plus ancien d'abord
  })
  it('montant saisi à la main si pas de lignes ventilées', () => {
    const a = dos({ statut: 'Facturé', montant_vitrage: null, montant_pose: null, total_assureur: 777 })
    expect(computeMetrics([a], { [a.id]: ago(1) }, NOW).encoursTotal).toBe(777)
  })
  it('« Facturé » forcé à la main sans étape cochée : daté depuis le changement de statut', () => {
    const a = dos({ statut: 'Facturé', statut_change_at: ago(31) })
    const m = computeMetrics([a], {}, NOW)
    expect(m.encours[0].items[0].days).toBe(31); expect(m.alerts.map((x) => x.kind)).toEqual(['impaye30'])
  })
  it('alertes J+15 (orange) et J+30 (rouge), rouge en premier', () => {
    const a = dos({ statut: 'Facturé' }), b = dos({ statut: 'Facturé' }), c = dos({ statut: 'Facturé' })
    const m = computeMetrics([a, b, c], { [a.id]: ago(14), [b.id]: ago(15), [c.id]: ago(30) }, NOW)
    expect(m.alerts.map((x) => [x.dossier.id, x.kind, x.severity])).toEqual([[c.id, 'impaye30', 'red'], [b.id, 'relance15', 'orange']])
  })
  it('dossier bloqué plus de 7 jours (pas Facturé, Payé ni Clos)', () => {
    const a = dos({ statut: 'Planifié', statut_change_at: ago(8) }), b = dos({ statut: 'Planifié', statut_change_at: ago(7) })
    const c = dos({ statut: 'Facturé', statut_change_at: ago(20) }), d = dos({ statut: 'Clos', statut_change_at: ago(90) })
    const m = computeMetrics([a, b, c, d], { [c.id]: ago(2) }, NOW)
    expect(m.alerts.filter((x) => x.kind === 'bloque').map((x) => x.dossier.id)).toEqual([a.id])
  })
  it('déclaration tardive : plus de 5 jours ouvrés après le sinistre', () => {
    // sinistre lundi 05/10 : déclaré lundi 12/10 = 5 jours ouvrés (ok) ; mardi 13/10 = 6 (tardif)
    const ok = dos({ date_sinistre: '2026-10-05', date_declaration: '2026-10-12' })
    const late = dos({ date_sinistre: '2026-10-05', date_declaration: '2026-10-13' })
    const pending = dos({ date_sinistre: '2026-10-05', date_declaration: null }) // jamais déclaré, on est le 30/10
    const closed = dos({ statut: 'Clos', date_sinistre: '2026-01-05', date_declaration: null })
    const m = computeMetrics([ok, late, pending, closed], {}, NOW)
    expect(m.alerts.filter((x) => x.kind === 'declaration').map((x) => x.dossier.id).sort()).toEqual([late.id, pending.id].sort())
  })
  it('flux : prêt pour calibrage, et dossier envoyé mais jamais ouvert par le technicien', () => {
    const a = dos({ statut: 'Posé', calibrage_requis: true, tech_done_at: ago(2), sent_to_calibreur_at: null })
    const b = dos({ statut: 'Posé', calibrage_requis: true, tech_done_at: ago(2), sent_to_calibreur_at: ago(1) })
    const c = dos({ statut: 'Planifié', sent_to_tech_at: ago(2), tech_seen_at: null })
    const e = dos({ statut: 'Planifié', sent_to_tech_at: ago(2), tech_seen_at: ago(1) })
    const m = computeMetrics([a, b, c, e], {}, NOW)
    expect(m.alerts.filter((x) => x.kind === 'calibrage').map((x) => x.dossier.id)).toEqual([a.id])
    expect(m.alerts.filter((x) => x.kind === 'non_ouvert').map((x) => x.dossier.id)).toEqual([c.id])
  })
})

describe('alertes corrigées après audit (21/11/2026)', () => {
  it('un dossier annulé n’est ni actif ni en alerte', () => {
    const m = computeMetrics([dos({ statut: 'Annulé', statut_change_at: ago(30), sent_to_tech_at: ago(5) })], {}, NOW, { billing: false })
    expect(m.actifs).toBe(0); expect(m.alerts).toEqual([])
  })
  it('« pas ouvert » ignoré quand l’intervention est faite', () => {
    const m = computeMetrics([dos({ statut: 'Posé', sent_to_tech_at: ago(5), tech_done_at: ago(1) })], {}, NOW, { billing: false })
    expect(m.alerts.filter((a) => a.kind === 'non_ouvert')).toEqual([])
  })
  it('un dossier planifié avec un RDV à venir n’est pas « bloqué »', () => {
    const m = computeMetrics([dos({ statut: 'Planifié', statut_change_at: ago(10), date_intervention: '2026-11-05' })], {}, NOW, { billing: false })
    expect(m.alerts.filter((a) => a.kind === 'bloque')).toEqual([])
  })
  it('pluriel correct : « 1 jour », « 3 jours »', () => {
    const m = computeMetrics([dos({ statut: 'Planifié', sent_to_tech_at: ago(1) }), dos({ statut: 'Planifié', sent_to_tech_at: ago(3) })], {}, NOW, { billing: false })
    expect(m.alerts.map((a) => a.text)).toEqual(expect.arrayContaining([expect.stringContaining('il y a 1 jour,'), expect.stringContaining('il y a 3 jours,')]))
  })
})
