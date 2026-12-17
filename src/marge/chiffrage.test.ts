import { describe, expect, it } from 'vitest'
import { CHIFFRAGE_DEFAUT, cadeauAProposer, chiffrer, estimerPrixVitrage, relevesDepuisDocuments, type ReleveVitrage } from './chiffrage'

// 11/12/2026 : chiffrage maison sur les pièces (jamais sur Sidexa) et cadeau à proposer.
const releve = (o: Partial<ReleveVitrage>): ReleveVitrage => ({ eurocodes: [], marque: null, modele: null, annee: null, prixHT: 100, date: '2026-12-01', document: 'VSF', dossier: null, ...o })
const connus = [
  releve({ eurocodes: ['2436AGNMV'], marque: 'RENAULT', modele: 'CLIO', annee: 2021, prixHT: 120, dossier: 'D-1' }),
  releve({ eurocodes: ['2436AGNMVZ'], marque: 'RENAULT', modele: 'CLIO', annee: 2020, prixHT: 130, dossier: 'D-2' }),
  releve({ eurocodes: ['8566AGSCMVZ'], marque: 'PEUGEOT', modele: '308', annee: 2019, prixHT: 210, dossier: 'D-3' }),
  releve({ eurocodes: ['8540AGNV'], marque: 'PEUGEOT', modele: '208', annee: 2018, prixHT: 150, dossier: 'D-4' }),
]

describe('prix du pare-brise sans API : appris de nos factures', () => {
  it('la facture du dossier passe avant tout', () => {
    expect(estimerPrixVitrage({ eurocodes: ['2436AGNMV'], marque: 'Renault', modele: 'Clio', annee: 2021 }, connus, { prixHT: 118, source: 'facture' })).toMatchObject({ prixHT: 118, source: 'facture' })
  })
  it('même Eurocode : médiane des factures', () => {
    expect(estimerPrixVitrage({ eurocodes: ['2436AGN'], marque: null, modele: null, annee: null }, connus)).toMatchObject({ prixHT: 125, source: 'eurocode', releves: 2 })
  })
  it('sans Eurocode : même modèle, année proche (accents et casse ignorés)', () => {
    expect(estimerPrixVitrage({ eurocodes: [], marque: 'renault', modele: 'Clio', annee: 2022 }, connus)).toMatchObject({ prixHT: 125, source: 'modele' })
    expect(estimerPrixVitrage({ eurocodes: [], marque: 'Renault', modele: 'Clio', annee: 2010 }, connus).source).toBe('marque')   // trop vieux pour le modèle : la marque
  })
  it('sinon la marque (2 factures au moins), sinon rien', () => {
    expect(estimerPrixVitrage({ eurocodes: [], marque: 'Peugeot', modele: '1007', annee: 2008 }, connus)).toMatchObject({ prixHT: 180, source: 'marque' })
    expect(estimerPrixVitrage({ eurocodes: [], marque: 'Fiat', modele: '500', annee: 2015 }, connus)).toMatchObject({ prixHT: null, source: 'aucune' })
  })
  it('relevés : seulement les vitrages rattachés sûrement (pas par le modèle), prix unitaire', () => {
    const lecture = { v: 1, type: 'fournisseur', lu_le: 'x', modele: 'm', typeDocument: 'facture', fournisseur: 'VSF', numero: '1', date: '2026-12-02', immatriculation: null, vehicule: null,
      totalHT: null, totalTVA: null, totalTTC: null, franchiseTTC: null, remarques: [], controles: [], verifie: null,
      resume: { recetteHT: null, piecesHT: null, piecesHTAVerifier: 0, fraisCommunsHT: 0, autresDossiers: [], parCategorie: {} },
      lignes: [
        { libelle: 'PB', reference: '2436AGNMV', quantite: 2, prixUnitaireHT: null, remise: null, montantHT: 240, montantTTC: null, categorie: 'vitrage', immatriculation: null, vehicule: null, numeroCommande: null, rattachement: 'ce_dossier', raison: null, par: 'eurocode' },
        { libelle: 'PB', reference: null, quantite: 1, prixUnitaireHT: null, remise: null, montantHT: 99, montantTTC: null, categorie: 'vitrage', immatriculation: null, vehicule: null, numeroCommande: null, rattachement: 'ce_dossier', raison: null, par: 'modele' },
        { libelle: 'Kit', reference: null, quantite: 1, prixUnitaireHT: null, remise: null, montantHT: 15, montantTTC: null, categorie: 'kit', immatriculation: null, vehicule: null, numeroCommande: null, rattachement: 'ce_dossier', raison: null, par: 'eurocode' },
      ] }
    const r = relevesDepuisDocuments([{ id: 'd', label: 'VSF 1', created_at: '2026-12-02T00:00:00Z', lecture_ia: lecture, dossiers: { numero: 'D-9', marque: 'RENAULT', modele: 'CLIO', annee: 2021 } }])
    expect(r).toEqual([{ eurocodes: ['2436AGNMV'], marque: 'RENAULT', modele: 'CLIO', annee: 2021, prixHT: 120, date: '2026-12-02', document: 'VSF 1', dossier: 'D-9' }])
  })
})

describe('ébauche de devis maison et cadeau à proposer', () => {
  const prix = (p: number | null, source: 'facture' | 'modele' = 'facture') => ({ prixHT: p, source, detail: source === 'facture' ? 'facture' : 'même modèle', releves: 1 })
  const base = { vitrage: 'pare_brise', vitrageLibelle: 'Pare-brise', eurocodes: ['2436AGNMV'], accessoires: [], calibrage: false, technicienHT: 100, reseauHT: 0, autresHT: 0, recetteReelleHT: null, sidexaHT: null }
  it('forfait (règle du propriétaire) : ×2,6 / ×2,9 + kit 40 + calibrage ; chaque ligne justifiée', () => {
    const c = chiffrer({ ...base, prix: prix(100), calibrage: true, accessoires: [{ libelle: 'Enjoliveur', reference: 'X1', prixAchatHT: 10, document: 'VSF F-1' }] })
    expect(c.mode).toBe('forfait')
    expect(c.lignes.map((l) => l.libelle)).toEqual(['Pare-brise fourni et posé (Eurocode 2436AGNMV)', 'Kit de collage (colle, primaire, activateur)', 'Enjoliveur (réf. X1)', 'Calibrage caméra ADAS'])
    expect(c.venteBasseHT).toBe(260 + 40 + 26 + 250)
    expect(c.venteHauteHT).toBe(290 + 40 + 29 + 250)
    expect(c.lignes.every((l) => l.justification.length > 20)).toBe(true)
    expect(c.coutHT).toBe(100 + 15 + 105 + 100 + 10)
    expect(c.alertes).toEqual([])
  })
  it('mode détaillé quand la grille est remplie : pièce + main-d’œuvre (temps × taux)', () => {
    const c = chiffrer({ ...base, prix: prix(100) }, { ...CHIFFRAGE_DEFAUT, tauxHoraireHT: 60, tempsPose: { pare_brise: 2.5 }, coefPiece: 1.8 })
    expect(c.mode).toBe('detaille')
    expect(c.lignes.slice(0, 2).map((l) => [l.basseHT, l.hauteHT])).toEqual([[180, 180], [150, 150]])
  })
  it('exemple type Dupont : ~520 € facturés → cadeau minimum 15 €, pas 50 €', () => {
    const c = chiffrer({ ...base, prix: prix(90), reseauHT: 30, recetteReelleHT: 520 / 1.2 })
    expect(c.baseMarge).toBe('reelle')
    expect(c.cadeau!.montant).toBe(15)
  })
  it('cadeau suggéré : jamais moins de 15 €, ~35 € pour 500 € de marge (Évangélista), rien hors pare-brise', () => {
    expect(cadeauAProposer(120)!.montant).toBe(15)
    expect(cadeauAProposer(-20)!.montant).toBe(0)
    expect(cadeauAProposer(500, CHIFFRAGE_DEFAUT, 'lunette_arriere')!.montant).toBe(0)
    expect(cadeauAProposer(500, CHIFFRAGE_DEFAUT, 'lunette_arriere')!.explication).toMatch(/Pas de cadeau/)
    expect(cadeauAProposer(500, { ...CHIFFRAGE_DEFAUT, cadeauMin: 5 })!.montant).toBe(35)
    expect(cadeauAProposer(160, { ...CHIFFRAGE_DEFAUT, cadeauMin: 5 })!.montant).toBe(15)
    expect(cadeauAProposer(250)!.montant).toBe(15)
    expect(cadeauAProposer(500)!.montant).toBe(35)
    expect(cadeauAProposer(900)!.montant).toBe(75)
    expect(cadeauAProposer(900, { ...CHIFFRAGE_DEFAUT, cadeauMax: 50 })!.montant).toBe(50)
    expect(cadeauAProposer(null)).toBeNull()
  })
  it('Sidexa : comparaison seulement, alerte si on dépasse de plus de 10 %', () => {
    const c = chiffrer({ ...base, prix: prix(100), sidexaHT: 250 })
    expect(c.venteBasseHT).toBe(300)
    expect(c.ecartSidexa!.pct).toBe(26)
    expect(c.alertes.some((a) => /dépasse Sidexa/.test(a))).toBe(true)
  })
  it('prix estimé par le modèle et pas d’Eurocode : signalés comme fragiles face à un expert', () => {
    const c = chiffrer({ ...base, eurocodes: [], prix: prix(100, 'modele') })
    expect(c.alertes).toHaveLength(2)
  })
  it('prix du verre inconnu : pas de chiffrage, pas de cadeau', () => {
    const c = chiffrer({ ...base, prix: prix(null) })
    expect([c.venteBasseHT, c.coutHT, c.cadeau, c.lignes.length]).toEqual([null, null, null, 0])
  })
})
