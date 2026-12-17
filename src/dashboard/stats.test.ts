import { describe, expect, it } from 'vitest'
import { calculerTableau, estTest, plateformeDe, tendance, type LeadStat } from './stats'
import type { Dossier } from '../dossiers/types'

// Mardi 15 décembre 2026, midi (heure locale)
const NOW = new Date(2026, 11, 15, 12, 0, 0)
const il = (n: number) => new Date(2026, 11, 15 - n, 10, 0, 0).toISOString()
const jourIl = (n: number) => { const d = new Date(2026, 11, 15 - n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
let k = 0
const dos = (o: Partial<Dossier>): Dossier => ({
  id: `d${++k}`, numero: `D-${k}`, statut: 'Nouveau', statut_change_at: il(1), created_at: il(1), plaque: 'AA-111-AA', equipements: {}, assureur: 'AXA',
  client_telephone: '0600000000', client_email: null, client_nom: 'Martin', date_intervention: null, tech_done_at: null, etape_bureau: 'nouveau', ...o,
} as unknown as Dossier)
const lead = (o: Partial<LeadStat>): LeadStat => ({ source: 'LeadGold · Meta', created_at: il(0), demande_at: null, dossier_id: null, telephone: '0611111111', email: null, contact_nom: 'Durand', ...o })

describe('tableau de bord en graphiques', () => {
  it('reconnaît le contact de test et les plateformes', () => {
    expect(estTest('07 83 25 91 57', null, null)).toBe(true)
    expect(estTest('+33783259157', null, null)).toBe(true)
    expect(estTest(null, 'yaronejami730@gmail.com', null)).toBe(true)
    expect(estTest('0600000000', 'client@gmail.com', 'Martin')).toBe(false)
    expect(plateformeDe('LeadGold · Google')).toBe('google')
    expect(plateformeDe('Facebook lead ads')).toBe('meta')
    expect(plateformeDe('landing')).toBe('site')
    expect(plateformeDe(null)).toBe('autre')
  })

  it('tendance : écart et pourcentage, sans division par zéro', () => {
    expect(tendance(6, 4)).toEqual({ actuel: 6, avant: 4, ecart: 2, pct: 50 })
    expect(tendance(3, 0).pct).toBeNull()
  })

  it('compte créés et posés dans la période et la période d’avant, hors test', () => {
    const rows = [
      dos({ created_at: il(0) }), dos({ created_at: il(6) }), dos({ created_at: il(8) }), // 2 dans les 7 j, 1 avant
      dos({ created_at: il(20), statut: 'Posé', tech_done_at: il(2) }),
      dos({ created_at: il(20), statut: 'Clos', date_intervention: jourIl(9) }), // posé la semaine d'avant (repli sur la date d'intervention)
      dos({ created_at: il(0), client_telephone: '0783259157' }), // test : ignoré
    ]
    const t = calculerTableau(rows, [], 7, NOW)
    expect(t.serie).toHaveLength(7)
    expect(t.serie[6]!.jour).toBe(jourIl(0))
    expect(t.crees).toMatchObject({ actuel: 2, avant: 1 })
    expect(t.poses).toMatchObject({ actuel: 1, avant: 1 })
  })

  it('camembert des étapes : dossiers en cours seulement, étape vide = Nouveau', () => {
    const rows = [dos({ etape_bureau: 'attente_verif_rg' }), dos({ etape_bureau: 'attente_verif_rg' }), dos({ etape_bureau: null }), dos({ statut: 'Clos', etape_bureau: 'chez_rg' })]
    const t = calculerTableau(rows, [], 30, NOW)
    expect(t.enCours).toBe(3)
    expect(t.aEnvoyerRG).toBe(2)
    expect(t.etapes.map((e) => [e.cle, e.n])).toEqual([['nouveau', 1], ['attente_verif_rg', 2]])
  })

  it('provenance des leads et leads du jour contre hier', () => {
    const leads = [lead({}), lead({ source: 'LeadGold · Google', dossier_id: 'x' }), lead({ created_at: il(1) }), lead({ created_at: il(40) }), lead({ telephone: '0783259157' })]
    const t = calculerTableau([], leads, 30, NOW)
    expect(t.leadsJour).toMatchObject({ actuel: 2, avant: 1 })
    expect(t.provenance.map((p) => [p.cle, p.n, p.dossiers])).toEqual([['meta', 2, 0], ['google', 1, 1]])
    expect(t.leads).toMatchObject({ actuel: 3, avant: 1 })
    expect(t.leadsVersDossier).toBe(1)
  })

  it('assureurs regroupés quelle que soit l’écriture, au-delà de 6 dans « Autres »', () => {
    const noms = ['AXA', 'axa ', 'MAIF', 'Allianz', 'GMF', 'MACIF', 'Groupama', 'Matmut', null]
    const t = calculerTableau(noms.map((a) => dos({ assureur: a, created_at: il(0) })), [], 7, NOW)
    expect(t.assureurs[0]).toMatchObject({ nom: 'AXA', n: 2 })
    expect(t.assureurs).toHaveLength(7)
    expect(t.assureurs[6]).toMatchObject({ cle: '_autres', n: 2 })
  })

  it('poses de la semaine (lundi → dimanche) contre la semaine d’avant', () => {
    // NOW = mardi 15/12 : semaine du 14 au 20, semaine d'avant du 7 au 13
    const rows = [dos({ date_intervention: '2026-12-14' }), dos({ date_intervention: '2026-12-20' }), dos({ date_intervention: '2026-12-13' }), dos({ date_intervention: '2026-12-16', statut: 'Annulé' })]
    expect(calculerTableau(rows, [], 7, NOW).semaine).toMatchObject({ actuel: 2, avant: 1 })
  })
})
