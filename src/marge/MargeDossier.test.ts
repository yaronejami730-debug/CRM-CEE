import { describe, expect, it } from 'vitest'
import { calculerDossier } from './moteur-marge'
import { avecFactureLue, fusionChamps, fusionSaisie, tresorerie, versMoteur } from './MargeDossier'

const base = { facture: '675,21', factureMode: 'TTC' as const, calibFacture: '', deduite: false, franchise: '', franchiseQui: 'client' as const,
  cadeau: '50', cadeauCheque: true, verre: '106,71', verreMode: 'HT' as const, technicien: '80', technicienTVA: false,
  calibrage: false, calibCout: '105', reseau: '30', lead: '82,69', autres: '' }

describe('onglet Marge : champs saisis → moteur', () => {
  // 10/12/2026 : l’acquisition (82,69 dans les anciennes saisies) n’entre plus dans la marge du dossier : 213,28 → 295,97
  it('dossier Dupont : 562,68 HT facturés, 295,97 HT de marge (sans acquisition), preuve par la trésorerie juste', () => {
    const s = versMoteur(base), r = calculerDossier(s)
    expect(r.factureHT).toBe(562.68)
    expect(r.margeHT).toBe(295.97)
    expect(tresorerie(s, r).juste).toBe(true)
  })
  it('facture assurance déjà sans la franchise, franchise payée par le client : la franchise revient dans le chiffre d’affaires', () => {
    const r = calculerDossier(versMoteur({ ...base, facture: '615,21', deduite: true, franchise: '60', franchiseQui: 'client' }))
    expect(r.factureHT).toBe(562.68)
  })
  it('franchise offerte en remise : perte du HT (60 TTC → 50 HT)', () => {
    const r = calculerDossier(versMoteur({ ...base, franchise: '60', franchiseQui: 'remise' }))
    expect(r.margeHT).toBe(245.97)
  })
  it('franchise pas encaissée : perte du TTC entier (60), preuve juste', () => {
    const s = versMoteur({ ...base, franchise: '60', franchiseQui: 'perdue' }), r = calculerDossier(s)
    expect(r.margeHT).toBe(235.97)
    expect(tresorerie(s, r).juste).toBe(true)
  })
})

// 17/12/2026 (relecture, constat 5) : une réponse lente (lecture de la facture, lecture ou analyse du devis) ne ramène plus l'ancien état.
// On rejoue la file de React : chaque mise à jour fonctionnelle s'applique à l'état le plus récent, dans l'ordre d'arrivée.
type Etat = ReturnType<typeof fusionChamps>
describe('onglet Marge : mises à jour sur l’état le plus récent', () => {
  const fa = { total_ht: 562.68, total_ttc: 675.21, franchise_ttc: null, franchise_deduite: false }

  it('facture lue après 20 s : le cadeau tapé pendant l’attente (80) reste, la recette vient du document', () => {
    let etat: Etat = { ...base, cadeau: '50' }
    // l'administrateur tape 80 dans « Valeur TTC » de l'attestation pendant la lecture (onValeur → maj)
    etat = fusionChamps(etat, { cadeau: '80', cadeauCheque: true })
    // la lecture revient : setC((c0) => avecFactureLue(c0, fa, calib))
    etat = avecFactureLue(etat, fa, 0)
    expect(etat?.cadeau).toBe('80')
    expect(etat?.facture).toBe('562,68')
    expect(etat?.factureMode).toBe('HT')
    expect(etat?.sources?.facture).toBe('document')
  })

  it('analyse du devis revenue tard (onEtat → maj({ devis })) : seul le devis change, le cadeau saisi entre-temps reste', () => {
    let etat: Etat = { ...base, cadeau: '50' }
    etat = fusionChamps(etat, { cadeau: '80' })
    const devis = { origine: [], totalHT: 500, totalTTC: 600, coches: {}, analyse: { propositions: [], remarques: '', ecartees: 0, le: '2026-12-17T10:00:00Z' } }
    etat = fusionChamps(etat, { devis })
    expect(etat?.cadeau).toBe('80')
    expect(etat?.devis?.analyse?.le).toBe('2026-12-17T10:00:00Z')
  })

  it('saisie à la main juste après une lecture : la source « document » de la recette n’est pas effacée', () => {
    let etat: Etat = { ...base, sources: { technicien: 'contrat' } }
    etat = avecFactureLue(etat, fa, 0)
    etat = fusionSaisie(etat, 'verre', { verre: '120' })
    expect(etat?.verre).toBe('120')
    expect(etat?.sources).toEqual({ technicien: 'contrat', facture: 'document', verre: 'manuel' })
  })

  it('facture lue : TTC seul, calibrage facturé, franchise lue ; franchise non lue = celle déjà saisie', () => {
    const e = avecFactureLue({ ...base, franchise: '60', calibFacture: '' }, { total_ht: null, total_ttc: 675.21, franchise_ttc: null, franchise_deduite: null }, 105)
    expect(e).toMatchObject({ facture: '675,21', factureMode: 'TTC', calibFacture: '105', calibrage: true, franchise: '60', deduite: false })
    expect(avecFactureLue({ ...base }, { ...fa, franchise_ttc: 100, franchise_deduite: true }, 0)).toMatchObject({ franchise: '100', deduite: true, calibrage: false })
  })

  it('onglet pas encore chargé (état vide) : rien n’est créé', () => {
    expect(fusionChamps(null, { cadeau: '80' })).toBeNull()
    expect(fusionSaisie(null, 'verre', { verre: '1' })).toBeNull()
    expect(avecFactureLue(null, fa, 0)).toBeNull()
  })
})
