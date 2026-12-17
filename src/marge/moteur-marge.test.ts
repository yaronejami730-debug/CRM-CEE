import { describe, expect, it } from 'vitest'
import { calculerCoutAcquisition, calculerDossier } from './moteur-marge'

// Dossier de référence (Dupont, sans calibrage) : test obligatoire du cahier des charges, point E / K
// 10/12/2026 : le coût d’acquisition n’entre plus dans la marge du dossier (règle du propriétaire) : 213,28 + 82,69 = 295,97
describe('moteur de marge : dossier Dupont', () => {
  const acq = calculerCoutAcquisition({ forfaitMensuelHT: 1000, budgetsJournaliersHT: [60, 50], joursDePubSurLaPeriode: 30, dossiersAcquis: 52 })
  const r = calculerDossier({
    verreFacture: { valeur: 675.21, mode: 'TTC' },
    verreAchat: { valeur: 106.71, mode: 'HT' },
    technicien: { valeur: 80, mode: 'HT' }, technicienAvecTVA: false,
    cadeau: { valeur: 50, mode: 'TTC' }, cadeauSansTVA: true,
    reseau: { valeur: 30, mode: 'HT' },
    lead: { valeur: acq.coutParDossierHT, mode: 'HT' },
  })
  it('coût d’acquisition : (1 000 + 110 × 30) / 52 = 82,69', () => expect(acq.coutParDossierHT).toBe(82.69))
  it('facture 562,68 HT', () => expect(r.factureHT).toBe(562.68))
  it('marge 295,97 HT : le lead transmis est ignoré', () => expect(r.margeHT).toBe(295.97))
  it('aucune ligne Lead dans les coûts', () => expect(r.lignesCouts.some((l) => /lead|acquisition/i.test(l.libelle))).toBe(false))
  it('statut à éviter (< 300)', () => expect(r.statut).toBe('A_EVITER'))
})
