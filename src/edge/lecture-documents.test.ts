import { describe, expect, it } from 'vitest'
import {
  corrigerRattachement, lectureValide, lireCorpsLecture, normaliser, plaqueNorm, rattacher, requeteLecture, typeDuKind,
} from '../../supabase/functions/_shared/lecture-documents'
import { lectureMarge } from '../marge/lecture-documents'

// 10/12/2026 : devis Réseau Glace et factures fournisseur (VSF, Distri Pare-Brise) lus par l'IA ; l'humain contrôle.
const ligne = (o: Record<string, unknown>) => ({ libelle: 'x', reference: null, quantite: 1, prix_unitaire_ht: null, remise: null, montant_ht: null, montant_ttc: null,
  categorie: 'autre', immatriculation: null, vehicule: null, numero_commande: null, rattachement: 'incertain', raison: null, ...o })

const vsf = {
  fournisseur: 'VSF', type_document: 'facture', numero: 'F-889', date: '2026-12-05', immatriculation: null, vehicule: null,
  total_ht: 545, total_tva: 109, total_ttc: 654, remarques: [],
  lignes: [
    ligne({ libelle: 'Pare-brise 308', reference: '2441AGSMVZ', categorie: 'vitrage', montant_ht: 210, immatriculation: 'ab-123-cd', vehicule: 'Peugeot 308', numero_commande: '4521', rattachement: 'ce_dossier' }),
    ligne({ libelle: 'Kit colle', categorie: 'kit', montant_ht: 15, immatriculation: 'AB 123 CD', rattachement: 'ce_dossier' }),
    ligne({ libelle: 'Pare-brise Clio', reference: '6026AGSV', categorie: 'vitrage', montant_ht: 180, immatriculation: 'GH-456-JK', vehicule: 'Renault Clio', rattachement: 'autre_dossier' }),
    ligne({ libelle: 'Pare-brise Golf', categorie: 'vitrage', montant_ht: 110, vehicule: 'VW Golf', numero_commande: '4530', rattachement: 'autre_dossier' }),
    ligne({ libelle: 'Joint 308', categorie: 'kit', montant_ht: 20, vehicule: 'Peugeot 308', rattachement: 'ce_dossier' }),
    ligne({ libelle: 'Frais de port', categorie: 'frais', montant_ht: 10, rattachement: 'incertain' }),
  ],
}

describe('lecture des documents : facture fournisseur à plusieurs véhicules', () => {
  const l = normaliser('fournisseur', vsf, 'AB-123-CD', 'gpt-5-mini', new Date('2026-12-10T10:00:00Z'))
  it('la plaque décide, pas l’IA ; sans plaque, le modèle (un seul article désigné) rattache, marqué « à contrôler »', () => {
    expect(l.lignes.map((x) => x.rattachement)).toEqual(['ce_dossier', 'ce_dossier', 'autre_dossier', 'autre_dossier', 'ce_dossier', 'frais_communs'])
    expect(l.lignes.map((x) => x.par ?? null)).toEqual(['plaque', 'plaque', null, null, 'modele', null])
  })
  it('résumé : pièces de ce dossier, à vérifier, frais communs, autres dossiers', () => {
    expect(l.resume.piecesHT).toBe(245)
    expect(l.resume.piecesHTAVerifier).toBe(0)
    expect(l.resume.fraisCommunsHT).toBe(10)
    expect(l.resume.autresDossiers).toEqual([
      { immatriculation: 'GH-456-JK', vehicule: 'Renault Clio', numeroCommande: null, montantHT: 180, lignes: 1 },
      { immatriculation: null, vehicule: 'VW Golf', numeroCommande: '4530', montantHT: 110, lignes: 1 },
    ])
  })
  it('contrôles : totaux cohérents, ligne à vérifier signalée', () => {
    expect(l.controles).toEqual([])
  })
  it('correction humaine : recalcule le résumé et retire « contrôlé »', () => {
    const c = corrigerRattachement({ ...l, verifie: { par: 'A', le: 'x' } }, 4, 'a_verifier')
    expect(c.lignes[4]).toMatchObject({ rattachement: 'a_verifier', corrige: true, par: null })
    expect(c.resume.piecesHT).toBe(225)
    expect(c.resume.piecesHTAVerifier).toBe(20)
    expect(c.verifie).toBeNull()
    expect(c.controles).toEqual(['1 ligne à vérifier (ni plaque ni Eurocode du dossier) : saisissez l’Eurocode du dossier ou choisissez à la main.'])
  })
  it('dossier sans plaque : jamais « ce dossier » par une plaque ; seulement le modèle, à contrôler', () => {
    const s = normaliser('fournisseur', vsf, null, 'm')
    expect(s.lignes.filter((x) => x.rattachement === 'ce_dossier').map((x) => x.par)).toEqual(['modele'])
  })
  it('deux vitrages du même modèle sans plaque ni Eurocode : impossible de choisir, tout reste à la main', () => {
    const s = normaliser('fournisseur', { ...vsf, lignes: [
      ligne({ libelle: 'PB Clio A', categorie: 'vitrage', montant_ht: 180, vehicule: 'Renault Clio', rattachement: 'ce_dossier' }),
      ligne({ libelle: 'PB Clio B', categorie: 'vitrage', montant_ht: 185, vehicule: 'Renault Clio', rattachement: 'ce_dossier' }),
    ] }, 'AB-123-CD', 'm')
    expect(s.lignes.map((x) => x.rattachement)).toEqual(['a_verifier', 'a_verifier'])
    expect(s.resume.piecesHT).toBeNull()
  })
  it('plaque du document appliquée aux lignes quand le document entier concerne un seul véhicule', () => {
    const s = normaliser('fournisseur', { ...vsf, immatriculation: 'AB123CD', lignes: [ligne({ montant_ht: 50, categorie: 'vitrage', rattachement: 'incertain' })] }, 'ab-123-cd', 'm')
    expect(s.lignes[0].rattachement).toBe('ce_dossier')
  })
})

describe('lecture des documents : devis / facture Réseau Glace', () => {
  const rg = { type_document: 'facture', numero: 'RG1', date: '2026-12-01', immatriculation: 'AB-123-CD', vehicule: 'Peugeot 308', total_ht: 700, total_tva: 140, total_ttc: 840, franchise_ttc: 100, remarques: ['page 2 floue'],
    lignes: [ligne({ categorie: 'vitrage', montant_ht: 400 }), ligne({ categorie: 'main_oeuvre', montant_ht: 150 }), ligne({ categorie: 'calibrage', montant_ht: 150 }), ligne({ categorie: 'franchise', montant_ht: -83.33 })] }
  const l = normaliser('reseauglace', rg, 'AB-123-CD', 'm')
  it('recette HT = total HT, détail par catégorie, franchise hors somme', () => {
    expect(l.resume.recetteHT).toBe(700)
    expect(l.resume.parCategorie).toMatchObject({ vitrage: 400, main_oeuvre: 150, calibrage: 150 })
    expect(l.controles).toEqual([])
    expect(l.lignes[0].rattachement).toBeNull()
    expect(l.remarques).toEqual(['page 2 floue'])
  })
  it('sans total écrit : somme des lignes, et le contrôle le dit', () => {
    const s = normaliser('reseauglace', { ...rg, total_ht: null }, null, 'm')
    expect(s.resume.recetteHT).toBe(700)
    expect(s.controles).toContain('Total HT introuvable sur le document.')
  })
  it('la réponse de l’IA est bornée (montant absurde, catégorie inconnue, date mal formée)', () => {
    const s = normaliser('reseauglace', { ...rg, date: '01/12/2026', lignes: [ligne({ categorie: 'bidon', montant_ht: 1e12 })] }, null, 'm')
    expect(s.date).toBeNull()
    expect(s.lignes[0]).toMatchObject({ categorie: 'autre', montantHT: null })
  })
})

describe('lecture des documents : utilitaires', () => {
  it('plaques comparables', () => { expect(plaqueNorm(' ab-123 cd ')).toBe('AB123CD') })
  it('rattacher : plaque différente → autre dossier même si l’IA dit ce dossier', () => {
    expect(rattacher('ce_dossier', 'GH-456-JK', 'AB-123-CD').r).toBe('autre_dossier')
    expect(rattacher('incertain', null, 'AB-123-CD').r).toBe('a_verifier')
  })
  it('kinds lus', () => {
    expect(typeDuKind('facture_fournisseur')).toBe('fournisseur')
    expect(typeDuKind('devis_reseauglace')).toBe('reseauglace')
    expect(typeDuKind('facture')).toBe('reseauglace')
    expect(typeDuKind('carte_grise_client')).toBeNull()
  })
  it('corps de requête', () => {
    expect(lireCorpsLecture(JSON.stringify({ document: '11111111-2222-3333-4444-555555555555' }))).toEqual({ ok: true, document: '11111111-2222-3333-4444-555555555555' })
    expect(lireCorpsLecture('{"document":"x"}').ok).toBe(false)
    expect(lireCorpsLecture('pas du json').ok).toBe(false)
  })
  it('la plaque du dossier ne part jamais chez OpenAI, la consigne multi-véhicules oui', () => {
    const r = JSON.stringify(requeteLecture('gpt-5-mini', 'fournisseur', 'application/pdf', 'QUJD', { plaque: 'EF-987-ZZ', marque: 'Peugeot', modele: '308', annee: 2020 }))
    expect(r).not.toContain('EF-987-ZZ')
    expect(r).toContain('Peugeot 308 (2020)')
    expect(r).toContain('PLUSIEURS pare-brise')
    expect(r).toContain('"strict":true')
  })
  it('lecture rangée en base : format vérifié', () => {
    expect(lectureValide(null)).toBeNull()
    expect(lectureValide({ v: 2, type: 'fournisseur', lignes: [], resume: {} })).toBeNull()
  })
})

describe('lecture des documents : résumé du dossier pour la marge', () => {
  const fo = normaliser('fournisseur', vsf, 'AB-123-CD', 'm')
  const fo2 = normaliser('fournisseur', { ...vsf, numero: 'F-890' }, 'AB-123-CD', 'm')
  const devis = normaliser('reseauglace', { type_document: 'devis', total_ht: 650, lignes: [ligne({ montant_ht: 650 })] }, null, 'm')
  const facture = normaliser('reseauglace', { type_document: 'facture', total_ht: 700, lignes: [ligne({ montant_ht: 700 })] }, null, 'm')
  it('la facture l’emporte sur le devis ; les pièces de toutes les factures fournisseur s’additionnent', () => {
    const m = lectureMarge([
      { id: '1', created_at: '2026-12-02', lecture_ia: facture }, { id: '2', created_at: '2026-12-03', lecture_ia: devis },
      { id: '3', label: 'VSF 1', created_at: '2026-12-04', lecture_ia: fo }, { id: '4', label: 'VSF 2', created_at: '2026-12-05', lecture_ia: fo2 },
      { id: '5', created_at: '2026-12-06', lecture_ia: null },
    ])
    expect(m.recetteHT).toBe(700)
    expect(m.piecesHT).toBe(490)
    expect(m.piecesHTAVerifier).toBe(0)
    expect(m.autresDossiers).toHaveLength(4)
    expect(m.autresDossiers[0].document).toBe('VSF 1')
    expect(m.documents).toBe(4)
    expect(m.toutControle).toBe(false)
  })
  it('rien de lu', () => {
    expect(lectureMarge([])).toMatchObject({ recetteHT: null, piecesHT: null, documents: 0, toutControle: false, calibrageHT: null, ecartes: [] })
  })
  // 10/12/2026 (audit)
  it('bon de livraison + facture du même fournisseur : les pièces ne comptent qu’une fois', () => {
    const bl = normaliser('fournisseur', { ...vsf, type_document: 'bon_livraison', numero: 'BL-12' }, 'AB-123-CD', 'm')
    const m = lectureMarge([{ id: 'b', label: 'BL VSF', created_at: '2026-12-04', lecture_ia: bl }, { id: 'f', label: 'Facture VSF', created_at: '2026-12-05', lecture_ia: fo }])
    expect(m.piecesHT).toBe(245)
    expect(m.ecartes).toEqual(['BL VSF'])
    // le même document déposé deux fois ne compte qu'une fois ; un BL seul (sans facture) compte
    expect(lectureMarge([{ id: '1', created_at: '2026-12-04', lecture_ia: fo }, { id: '2', created_at: '2026-12-05', lecture_ia: fo }]).piecesHT).toBe(245)
    expect(lectureMarge([{ id: 'b', created_at: '2026-12-04', lecture_ia: bl }]).piecesHT).toBe(245)
  })
  it('ligne calibrage dans le document Réseau Glace : son montant HT est repris', () => {
    const avecCalib = normaliser('reseauglace', { type_document: 'facture', total_ht: 950, lignes: [ligne({ montant_ht: 700, categorie: 'vitrage' }), ligne({ libelle: 'Calibrage caméra', montant_ht: 250, categorie: 'calibrage' })] }, null, 'm')
    expect(lectureMarge([{ id: '1', created_at: '2026-12-02', lecture_ia: avecCalib }]).calibrageHT).toBe(250)
    expect(lectureMarge([{ id: '1', created_at: '2026-12-02', lecture_ia: facture }]).calibrageHT).toBeNull()
  })
})
