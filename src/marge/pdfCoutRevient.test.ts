import { describe, expect, it } from 'vitest'
import { buildCoutRevientPdf, informationsManquantes, type CoutRevientInput } from './pdfCoutRevient'
import { EMPTY_SOCIETE } from '../documents/pdfKit'

// 11/12/2026 : le coût de revient se calcule même incomplet, et le rapport dit ce qui manque.
const ligne = (o: Partial<CoutRevientInput['lignesFournisseur'][number]>) => ({
  libelle: 'Pare-brise', reference: null, quantite: 1, prixUnitaireHT: null, remise: null, montantHT: 180, montantTTC: null, categorie: 'vitrage' as const,
  immatriculation: null, vehicule: null, numeroCommande: null, rattachement: 'ce_dossier' as const, raison: null, document: 'VSF F-1', ...o,
})
const base: CoutRevientInput = {
  numero: 'D-26-0100', vehicule: 'Renault Clio (2021)', plaque: 'AB-123-CD', eurocodesDossier: ['2436AGNMV'], technicien: 'RIDE GLASS', calibrage: true,
  recetteHT: 650, recetteSource: 'document',
  postes: [
    { libelle: 'Pare-brise et pièces (VSF, Distri Pare-Brise)', montantHT: 195, source: 'document' },
    { libelle: 'Colle', montantHT: 15, source: 'defaut' },
    { libelle: 'Calibrage (calibreur)', montantHT: 105, source: 'defaut' },
    { libelle: 'Poseur : RIDE GLASS', montantHT: 100, source: 'contrat' },
    { libelle: 'Cadeau client', montantHT: null, source: 'absent' },
  ],
  cadeauChoisi: false, resultat: null,
  lignesFournisseur: [ligne({ reference: '2436AGNMVZ', par: 'eurocode' }), ligne({ libelle: 'Kit pose', categorie: 'kit', montantHT: 15, par: 'eurocode' })],
  lecturesControlees: true, documentsLus: 2,
}

describe('coût de revient : informations manquantes', () => {
  it('cadeau pas choisi et valeurs par défaut : signalés', () => {
    const m = informationsManquantes(base)
    expect(m).toContain('Cadeau client pas encore choisi : NON compté dans ce coût de revient.')
    expect(m.some((t) => t.startsWith('Colle : 15,00 € HT, valeur par défaut'))).toBe(true)
    expect(m.some((t) => t.startsWith('Calibrage (calibreur) : 105,00 € HT, valeur par défaut'))).toBe(true)
    expect(m.some((t) => /Eurocode/.test(t))).toBe(false)   // Eurocode de la facture = celui du dossier
  })
  it('Eurocode de la facture différent du dossier : alerte', () => {
    const m = informationsManquantes({ ...base, lignesFournisseur: [ligne({ reference: '8566AGSCMVZ', par: 'modele' })] })
    expect(m.some((t) => t.startsWith('ATTENTION : Eurocode lu sur la facture (8566AGSCMVZ) différent'))).toBe(true)
    expect(m.some((t) => /d’après le modèle de l’avis d’impôt/.test(t))).toBe(true)
  })
  it('rien de lu : recette, pièces, Eurocode et lignes à la main signalés', () => {
    const m = informationsManquantes({ ...base, recetteHT: null, recetteSource: 'absent', eurocodesDossier: [],
      postes: [{ libelle: 'Pare-brise et pièces (VSF, Distri Pare-Brise)', montantHT: null, source: 'absent' }],
      lignesFournisseur: [ligne({ rattachement: 'a_verifier', montantHT: 210 })] })
    expect(m[0]).toMatch(/^Recette Réseau Glace inconnue/)
    expect(m.some((t) => /^Prix du pare-brise et des pièces inconnu/.test(t))).toBe(true)
    expect(m.some((t) => /^Eurocode du dossier non saisi/.test(t))).toBe(true)
    expect(m.some((t) => /^1 ligne de facture fournisseur à rattacher À LA MAIN \(210,00 € HT non comptés\)/.test(t.replace(/ /g, ' ')))).toBe(true)
  })
  it('le PDF se crée', async () => {
    const b = await buildCoutRevientPdf(base, EMPTY_SOCIETE, new Date('2026-12-11T12:00:00Z'))
    expect(new TextDecoder().decode(b.slice(0, 5))).toBe('%PDF-')
  })
})

describe('ébauche de devis : PDF', () => {
  it('se crée avec et sans prix du vitrage', async () => {
    const { buildDevisEbauchePdf } = await import('./pdfDevisEbauche')
    const { chiffrer } = await import('./chiffrage')
    const prix = { prixHT: 100, source: 'facture' as const, detail: 'facture', releves: 1 }
    const e = { vitrage: 'pare_brise', vitrageLibelle: 'Pare-brise', prix, eurocodes: ['2436AGNMV'], accessoires: [], calibrage: true, technicienHT: 100, reseauHT: 0, autresHT: 0, recetteReelleHT: null, sidexaHT: null }
    for (const p of [prix, { ...prix, prixHT: null }]) {
      const b = await buildDevisEbauchePdf({ numero: 'D-1', client: 'Mme Test', vehicule: 'Renault Clio', plaque: null, vin: null, prix: p, ch: chiffrer({ ...e, prix: p }) }, EMPTY_SOCIETE, new Date('2026-12-11'))
      expect(new TextDecoder().decode(b.slice(0, 5))).toBe('%PDF-')
    }
  })
})

describe('pièces du dossier', () => {
  it('liste ce qui défend le dossier, rapport de calibrage seulement s’il y a un calibrage', async () => {
    const { piecesDossier } = await import('./pdfCoutRevient')
    const p = piecesDossier({ kinds: ['carte_grise_client', 'facture_fournisseur'], phases: ['avant'], photosClient: 0, eurocode: true, calibrage: false })
    expect(p.find((x) => x.libelle === 'Avis d’impôt')?.present).toBe(true)
    expect(p.find((x) => x.libelle === 'Photos avant')?.present).toBe(true)
    expect(p.find((x) => x.libelle === 'Photos après')?.present).toBe(false)
    expect(p.some((x) => x.libelle === 'Rapport de calibrage')).toBe(false)
    expect(piecesDossier({ kinds: [], phases: [], photosClient: 2, eurocode: false, calibrage: true }).find((x) => x.libelle === 'Rapport de calibrage')?.present).toBe(false)
  })
})
