import { describe, expect, it } from 'vitest'
import { calculerDossier } from './moteur-marge'
import { tresorerie, versMoteur } from './MargeDossier'
import { lectureMarge } from './lecture-documents'
import { categorieDossier, colleRetenue, coutTechnicien, horsIdf, margeSansAcquisition, preremplirMarge, type TarifTechnicien } from './tarif-technicien'

// 10/12/2026 : marge automatique HT selon le contrat du technicien (contrat RIDE GLASS, Annexe 1)
const RIDE: TarifTechnicien = {
  contact_id: '6957d770-2383-4fc7-a435-2d8a189b1450', pare_brise: 100, pare_brise_avis5: 110, vitre_laterale: 90,
  lunette_arriere: null, toit: null, colle_plafond: 30, sans_tva: true, idf_seulement: true, note: null,
}
const REG = { technicienDefaut: 80, calibrageCoutHT: 105, reseauHT: 30 }

describe('catégorie du vitrage', () => {
  it('pare-brise par défaut', () => expect(categorieDossier({})).toBe('pare_brise'))
  it('éléments cochés : vitre latérale, custode, déflecteur (triangulaire)', () => {
    expect(categorieDossier({ elements_endommages: ['Vitre porte latérale avant - [Gauche]'] })).toBe('laterale')
    expect(categorieDossier({ elements_endommages: ['Custode - [Droite]'] })).toBe('laterale')
    expect(categorieDossier({ elements_endommages: ['Vitre triangulaire avant - [Gauche]'] })).toBe('laterale')
  })
  it('colonne vitrage : lunette arrière, toit', () => {
    expect(categorieDossier({ vitrage: 'lunette_arriere' })).toBe('lunette')
    expect(categorieDossier({ vitrage: 'toit' })).toBe('toit')
    expect(categorieDossier({ vitrage: 'vitre_avant_droite' })).toBe('laterale')
  })
})

describe('Île-de-France', () => {
  it('75, 92, 77 : en Île-de-France', () => { expect(horsIdf('75056')).toBe(false); expect(horsIdf('92050')).toBe(false); expect(horsIdf('77284')).toBe(false) })
  it('60, 2A : hors Île-de-France', () => { expect(horsIdf('60057')).toBe(true); expect(horsIdf('2A004')).toBe(true) })
  it('lieu inconnu', () => expect(horsIdf(null)).toBe(null))
})

describe('coût du technicien selon SON contrat (RIDE GLASS)', () => {
  const base = { tarif: RIDE, avis5: false, horsIdf: false, defaut: 80 }
  it('pare-brise 100 €, sans TVA', () => {
    const c = coutTechnicien({ ...base, categorie: 'pare_brise' })
    expect(c).toMatchObject({ montant: 100, source: 'contrat', avecTVA: false, plafondColle: 30 })
    expect(c.alertes).toEqual([])
  })
  it('pare-brise avec avis 5 étoiles : 110 €', () => expect(coutTechnicien({ ...base, categorie: 'pare_brise', avis5: true }).montant).toBe(110))
  it('l’avis 5 étoiles ne change rien sur une vitre latérale : 90 €', () => expect(coutTechnicien({ ...base, categorie: 'laterale', avis5: true }).montant).toBe(90))
  it('lunette arrière non renseignée : à compléter, coût par défaut', () => {
    const c = coutTechnicien({ ...base, categorie: 'lunette' })
    expect(c).toMatchObject({ montant: 80, source: 'defaut' })
    expect(c.alertes[0]).toMatch(/Lunette arrière : tarif non renseigné/)
  })
  it('lunette non renseignée mais prix figé sur le dossier : prix figé', () => expect(coutTechnicien({ ...base, categorie: 'lunette', prixFige: 95 })).toMatchObject({ montant: 95, source: 'prix_fige' }))
  it('hors Île-de-France : prix du contrat repris mais signalé', () => {
    const c = coutTechnicien({ ...base, categorie: 'pare_brise', horsIdf: true })
    expect(c.montant).toBe(100)
    expect(c.alertes[0]).toMatch(/hors Île-de-France/)
  })
  it('pas de contrat : prix figé, sinon défaut', () => {
    expect(coutTechnicien({ ...base, tarif: null, categorie: 'pare_brise', prixFige: 120 })).toMatchObject({ montant: 120, source: 'prix_fige' })
    expect(coutTechnicien({ ...base, tarif: null, categorie: 'pare_brise' })).toMatchObject({ montant: 80, source: 'defaut', plafondColle: null })
  })
  it('technicien avec TVA : avecTVA vrai', () => expect(coutTechnicien({ ...base, tarif: { ...RIDE, sans_tva: false }, categorie: 'pare_brise' }).avecTVA).toBe(true))
})

describe('colle : ligne distincte plafonnée à 30 € HT par pose', () => {
  it('sous le plafond', () => expect(colleRetenue(18, 30)).toEqual({ montant: 18, depasse: false }))
  it('au-dessus : plafonnée', () => expect(colleRetenue(45, 30)).toEqual({ montant: 30, depasse: true }))
  it('sans plafond connu', () => expect(colleRetenue(45, null)).toEqual({ montant: 45, depasse: false }))
})

describe('préremplissage de la marge', () => {
  it('contrat + défauts, sources indiquées, jamais d’acquisition', () => {
    const p = preremplirMarge({ dossier: { vitrage: 'pare_brise', rdv_code_insee: '75111' }, tarif: RIDE, avis5: false, reglages: REG })
    expect(p).toMatchObject({ technicien: 100, technicienTVA: false, calibCout: 105, reseau: 30, categorie: 'pare_brise' })
    expect(p.sources).toEqual({ technicien: 'contrat', calibCout: 'defaut', reseau: 'defaut', colle: 'defaut' })
    expect(p.facture).toBeUndefined()
  })
  it('documents lus : recette et pièces préremplies (source document)', () => {
    const p = preremplirMarge({ dossier: {}, tarif: RIDE, avis5: false, reglages: REG, lecture: { recetteHT: 562.68, piecesHT: 106.71 } })
    expect(p).toMatchObject({ facture: 562.68, verre: 106.71 })
    expect(p.sources).toMatchObject({ facture: 'document', verre: 'document' })
  })
  // 10/12/2026 (fusion des chantiers documents IA + marge) : le résumé lectureMarge() se branche tel quel sur la marge
  it('lectureMarge sans document lu : rien de prérempli, les valeurs par défaut restent', () => {
    const lm = lectureMarge([{ id: 'd1', created_at: '2026-12-10T10:00:00Z', lecture_ia: null }])
    expect(lm).toMatchObject({ recetteHT: null, piecesHT: null, documents: 0 })
    const p = preremplirMarge({ dossier: {}, tarif: RIDE, avis5: false, reglages: REG, lecture: lm })
    expect(p.facture).toBeUndefined(); expect(p.verre).toBeUndefined()
  })
})

describe('marge complète d’un dossier RIDE GLASS', () => {
  const champs = {
    facture: '600', factureMode: 'HT' as const, calibFacture: '200', deduite: false, franchise: '', franchiseQui: 'client' as const,
    cadeau: '', cadeauCheque: true, verre: '150', verreMode: 'HT' as const, technicien: '110', technicienTVA: false,
    calibrage: true, calibCout: '105', reseau: '30', autres: '', colle: '45', collePlafond: 30,
  }
  it('600 − (150 pièces + 110 technicien 5★ + 30 colle plafonnée + 105 calibreur + 30 réseau) = 175 HT', () => {
    const s = versMoteur(champs), r = calculerDossier(s)
    expect(r.factureHT).toBe(600)
    expect(r.lignesCouts.find((l) => l.libelle === 'Colle (technicien)')?.coutHT).toBe(30)
    expect(r.margeHT).toBe(175)
    expect(tresorerie(s, r).juste).toBe(true)
  })
  it('un ancien champ lead est ignoré', () => expect(calculerDossier(versMoteur({ ...champs, lead: '82,69' })).margeHT).toBe(175))
  it('technicien avec TVA : colle et technicien comptés HT, preuve juste', () => {
    const s = versMoteur({ ...champs, technicienTVA: true }), r = calculerDossier(s)
    expect(r.margeHT).toBe(175)
    expect(tresorerie(s, r).juste).toBe(true)
  })
})

describe('anciennes marges (avec acquisition)', () => {
  it('on rajoute le lead pour retrouver la marge du dossier', () => expect(margeSansAcquisition({ margeHT: 213.28, lead: 82.69 })).toBe(295.97))
  it('nouvelles marges : lead à 0', () => expect(margeSansAcquisition({ margeHT: 175, lead: 0 })).toBe(175))
})

// 10/12/2026 (audit) : calibrage facturé à Réseau Glace → repris dans la marge (avec le coût du calibreur)
describe('préremplissage : calibrage lu dans le document Réseau Glace', () => {
  const REG2 = { technicienDefaut: 80, calibrageCoutHT: 105, reseauHT: 0 }
  it('montant repris ; rien sans ligne calibrage', () => {
    expect(preremplirMarge({ dossier: {}, tarif: null, avis5: false, reglages: REG2, lecture: { recetteHT: 950, calibrageHT: 250 } }).calibFacture).toBe(250)
    expect(preremplirMarge({ dossier: {}, tarif: null, avis5: false, reglages: REG2, lecture: { recetteHT: 950 } }).calibFacture).toBeUndefined()
  })
})
