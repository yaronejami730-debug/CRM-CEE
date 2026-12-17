import { describe, expect, it } from 'vitest'
import {
  comparerEurocode, eurocodesDe, lignesPourAutreDossier, memeEurocode, normaliser, rattacher, rerattacher,
} from '../../supabase/functions/_shared/lecture-documents'
import { lectureMarge } from '../marge/lecture-documents'
import { preremplirMarge } from '../marge/tarif-technicien'

// 11/12/2026 (demande du propriétaire) : l'Eurocode saisi à la main dans le dossier rattache les lignes d'une facture VSF sans l'IA.
const ligne = (o: Record<string, unknown>) => ({ libelle: 'Pare-brise', reference: null, quantite: 1, prix_unitaire_ht: null, remise: null, montant_ht: null, montant_ttc: null,
  categorie: 'vitrage', immatriculation: null, vehicule: null, numero_commande: null, rattachement: 'incertain', raison: null, ...o })
// Une facture VSF, deux pare-brise de deux clients, aucune plaque écrite : seulement les Eurocodes
const vsf = {
  fournisseur: 'VSF', type_document: 'facture', numero: 'F-900', date: '2026-12-10', immatriculation: null, vehicule: null,
  lignes: [
    ligne({ libelle: 'PB Clio V', reference: '2436AGNMVZ', montant_ht: 180, rattachement: 'ce_dossier' }),
    ligne({ libelle: 'PB 308 II', reference: '8566 AGS CMVZ', montant_ht: 210, rattachement: 'ce_dossier' }),
    ligne({ libelle: 'Port', categorie: 'frais', montant_ht: 12, rattachement: 'frais_communs' }),
  ],
  total_ht: 402, total_tva: 80.4, total_ttc: 482.4, remarques: [],
}

describe('Eurocode : lecture et comparaison', () => {
  it('trouve les Eurocodes dans un texte libre, même avec un espace', () => {
    expect(eurocodesDe('6553LGSV5FD (vitre porte AVG) — type mine XS9HUC')).toEqual(['6553LGSV5FD'])
    expect(eurocodesDe('2436agnmv, 8566 AGSCMVZ')).toEqual(['2436AGNMV', '8566AGSCMVZ'])
    expect(eurocodesDe('')).toEqual([])
  })
  it('même vitrage : identique, ou options en plus dès 7 caractères', () => {
    expect(memeEurocode('2436AGNMV', '2436AGNMVZ')).toBe(true)
    expect(memeEurocode('2436AGN', '2436AGNMV')).toBe(true)
    expect(memeEurocode('2436AG', '2436AGNMV')).toBe(false)   // trop court : seulement le modèle
    expect(memeEurocode('2436AGNMV', '8566AGSCMVZ')).toBe(false)
  })
  it('comparerEurocode : null sans Eurocode d’un côté', () => {
    expect(comparerEurocode([], ['2436AGNMV'])).toBeNull()
    expect(comparerEurocode(['2436AGNMV'], [])).toBeNull()
    expect(comparerEurocode(['8566AGSCMVZ'], ['2436AGNMV'])).toBe('autre')
  })
  it('la plaque reste prioritaire sur l’Eurocode', () => {
    expect(rattacher('incertain', 'GH-456-JK', 'AB-123-CD', { ligne: ['2436AGNMV'], dossier: ['2436AGNMV'] }).r).toBe('autre_dossier')
    expect(rattacher('incertain', null, 'AB-123-CD', { ligne: ['2436AGNMV'], dossier: ['2436AGNMV'] }).r).toBe('ce_dossier')
  })
})

describe('Eurocode : facture VSF à deux véhicules', () => {
  it('sans Eurocode dans le dossier, tout est « à vérifier »', () => {
    const l = normaliser('fournisseur', vsf, 'AB-123-CD', 'gpt-5-mini')
    expect(l.resume.piecesHT).toBeNull()
    expect(l.resume.piecesHTAVerifier).toBe(390)
  })
  it('avec l’Eurocode du dossier, la bonne ligne est comptée et l’autre part dans « autre dossier »', () => {
    const l = normaliser('fournisseur', vsf, 'AB-123-CD', 'gpt-5-mini', new Date(), ['2436AGNMV'])
    expect(l.lignes.map((x) => x.rattachement)).toEqual(['ce_dossier', 'autre_dossier', 'frais_communs'])
    expect(l.resume.piecesHT).toBe(180)
    expect(l.resume.fraisCommunsHT).toBe(12)
  })
  it('Eurocode saisi après la lecture : rattachement refait sans l’IA, ligne corrigée à la main inchangée', () => {
    const l0 = normaliser('fournisseur', vsf, 'AB-123-CD', 'gpt-5-mini')
    const corr = { ...l0, lignes: l0.lignes.map((x, i) => (i === 1 ? { ...x, rattachement: 'a_verifier' as const, corrige: true } : x)) }
    const l1 = rerattacher(corr, 'AB-123-CD', ['2436AGNMV'])
    expect(l1.lignes.map((x) => x.rattachement)).toEqual(['ce_dossier', 'a_verifier', 'frais_communs'])
    expect(l1.resume.piecesHT).toBe(180)
    expect(rerattacher(l1, 'AB-123-CD', ['2436AGNMV'])).toBe(l1)   // rien ne change : même objet
  })
  it('la facture déposée dans le dossier de la Clio sert aussi au dossier de la 308', () => {
    const lClio = normaliser('fournisseur', vsf, 'AB-123-CD', 'gpt-5-mini', new Date(), ['2436AGNMV'])
    expect(lignesPourAutreDossier(lClio, 'GH-456-JK', ['8566AGSCMVZ']).montantHT).toBe(210)
    expect(lignesPourAutreDossier(lClio, 'GH-456-JK', ['2436AGNMV']).montantHT).toBe(0)   // la ligne de la Clio est déjà gardée par son dossier
    expect(lignesPourAutreDossier(lClio, 'GH-456-JK', []).montantHT).toBe(0)              // sans Eurocode : rien deviné
    const m = lectureMarge([], { docs: [{ id: 'd1', label: 'VSF F-900', created_at: '2026-12-10T10:00:00Z', lecture_ia: lClio }], plaque: 'GH-456-JK', eurocodes: ['8566AGSCMVZ'] })
    expect(m.piecesHT).toBe(210)
    expect(m.depuisAutresDossiers).toEqual([{ document: 'VSF F-900', montantHT: 210, lignes: 1 }])
  })
})

describe('Marge : colle comptée d’office', () => {
  const reglages = { technicienDefaut: 80, calibrageCoutHT: 105, reseauHT: 30, colleDefautHT: 15 }
  it('15 € HT par défaut, plafonnés par le contrat du technicien', () => {
    expect(preremplirMarge({ dossier: {}, tarif: null, avis5: false, reglages }).colle).toBe(15)
    const tarif = { colle_plafond: 10 } as unknown as Parameters<typeof preremplirMarge>[0]['tarif']
    expect(preremplirMarge({ dossier: {}, tarif, avis5: false, reglages }).colle).toBe(10)
  })
})
