import { describe, expect, it } from 'vitest'
import { ajouterJours, decompte, delaiPhrase, echeancePaiement, etatPose, euros, poseJustifiee, referencePose, referenceFacture, texteAppel, totalDecompte, type FactureDec, type PoseDec } from '../../supabase/functions/_shared/factures-tech'

// 10/12/2026 (SQL 154) : factures des techniciens, échéances du contrat (art. 10) et décompte par technicien
describe('échéance de paiement (contrat, art. 10)', () => {
  it('sans expert avant le 1er mars 2027 : entre 15 et 30 jours', () => {
    expect(echeancePaiement('2026-12-10', false)).toEqual({ regle: 'sans_expert_15_30', auPlusTot: '2026-12-25', auPlusTard: '2027-01-09', texte: expect.any(String) })
  })
  it('avec expert : au plus tard 60 jours', () => {
    const e = echeancePaiement('2026-12-10', true)
    expect(e?.regle).toBe('expert_60'); expect(e?.auPlusTot).toBeNull(); expect(e?.auPlusTard).toBe('2027-02-08')
  })
  it('à partir du 1er mars 2027, sans expert : 14 jours', () => {
    expect(echeancePaiement('2027-02-28', false)?.regle).toBe('sans_expert_15_30')
    const e = echeancePaiement('2027-03-01', false)
    expect(e?.regle).toBe('sans_expert_14'); expect(e?.auPlusTard).toBe('2027-03-15')
    expect(echeancePaiement('2027-03-01', true)?.regle).toBe('expert_60')
  })
  it('date absente ou invalide : pas d’échéance', () => {
    expect(echeancePaiement(null, false)).toBeNull(); expect(echeancePaiement('10/12/2026', false)).toBeNull()
  })
  it('ajouterJours traverse les mois et le passage à l’heure d’été', () => {
    expect(ajouterJours('2027-03-20', 14)).toBe('2027-04-03'); expect(ajouterJours('2026-12-31', 1)).toBe('2027-01-01')
  })
  it('phrase du délai envoyée au technicien', () => {
    expect(delaiPhrase(false, '2026-12-10')).toContain('entre 15 et 30 jours')
    expect(delaiPhrase(false, '2027-03-02')).toContain('14 jours')
    expect(delaiPhrase(true, '2027-03-02')).toContain('60 jours')
  })
})

describe('appel à facturation', () => {
  it('pose payable seulement terminée, avec toutes les photos, ni annulée ni suspendue', () => {
    const d = { tech_done_at: '2026-12-10T10:00:00Z', tech_contact_id: 'c1', statut: 'Posé', pose_suspendue_at: null }
    const req = ['avant', 'pendant', 'apres']
    expect(poseJustifiee(d, req, new Set(req))).toBe(true)
    expect(poseJustifiee(d, req, new Set(['avant', 'apres']))).toBe(false)
    expect(poseJustifiee({ ...d, tech_done_at: null }, req, new Set(req))).toBe(false)
    expect(poseJustifiee({ ...d, statut: 'Annulé' }, req, new Set(req))).toBe(false)
    expect(poseJustifiee({ ...d, pose_suspendue_at: '2026-12-10T09:00:00Z' }, req, new Set(req))).toBe(false)
    expect(poseJustifiee({ ...d, tech_contact_id: null }, req, new Set(req))).toBe(false)
  })
  it('texte : plaque / dossier, montant attendu, colle à part', () => {
    const t = texteAppel({ plaque: 'AB-123-CD', numero: 'D-26-0012', montant: 100 })
    expect(t.titre).toContain('Appel à facturation')
    expect(t.corps).toContain('AB-123-CD / D-26-0012 — montant attendu 100 € (+ colle)')
    expect(t.corps).toContain('ligne à part')
    expect(texteAppel({ numero: 'D-26-0012', montant: 110.5 }).corps).toContain('D-26-0012 — montant attendu 110,50 €')
    expect(texteAppel({}).corps).not.toContain('montant attendu')
    expect(referencePose({})).toBe('votre intervention')
  })
  it('référence facture et virement : plaque · dossier · NOM Prénom', () => {
    expect(referenceFacture({ plaque: 'ab-123-cd', numero: 'D-26-0078', client: 'JEANNOT Stéphane' })).toBe('AB-123-CD · D-26-0078 · JEANNOT Stéphane')
    expect(referenceFacture({ numero: 'D-26-0078' })).toBe('D-26-0078')
    expect(texteAppel({ plaque: 'AB-123-CD', numero: 'D-26-0078', client: 'JEANNOT Stéphane', montant: 100 }).corps).toContain('Référence à mettre sur la facture : AB-123-CD · D-26-0078 · JEANNOT Stéphane')
  })
  it('euros', () => { expect(euros(80)).toBe('80 €'); expect(euros(12.3)).toBe('12,30 €'); expect(euros(null)).toBe('0 €') })
})

describe('décompte par technicien', () => {
  const poses: PoseDec[] = [
    { dossier_id: 'd1', contact_id: 'A', montant_du: 100, colle: 20, payable_at: 'x', appel_at: 'x', facture_id: 'f1' },
    { dossier_id: 'd2', contact_id: 'A', montant_du: 100, colle: null, payable_at: 'x', appel_at: 'x', facture_id: 'f2', avec_expert: true },
    { dossier_id: 'd3', contact_id: 'A', montant_du: 110, payable_at: 'x', appel_at: 'x', facture_id: null },
    { dossier_id: 'd4', contact_id: 'B', montant_du: 80, payable_at: null, appel_at: null, facture_id: null },
    { dossier_id: 'd5', contact_id: null, montant_du: 80 },
  ]
  const factures: FactureDec[] = [
    { id: 'f1', contact_id: 'A', date_emission: '2026-11-01', montant: 120, payee_le: '2026-11-20', paye_montant: 120 },
    { id: 'f2', contact_id: 'A', date_emission: '2026-11-01', montant: 100 },
  ]
  it('dû, non facturé, facturé, payé, reste, retard, prochaine échéance', () => {
    const l = decompte(poses, factures, '2026-12-10')
    const a = l.find((x) => x.contact_id === 'A')!, b = l.find((x) => x.contact_id === 'B')!
    expect(a).toEqual({ contact_id: 'A', poses: 3, du: 330, nonFacture: 110, facture: 220, paye: 120, reste: 100, enRetard: 0, prochaineEcheance: '2026-12-31' })
    expect(b).toMatchObject({ poses: 1, du: 80, nonFacture: 80, facture: 0, reste: 0 })
    expect(l).toHaveLength(2)
  })
  it('facture sans expert dépassée : en retard', () => {
    const l = decompte([{ dossier_id: 'd', contact_id: 'A', montant_du: 100, facture_id: 'f' }], [{ id: 'f', contact_id: 'A', date_emission: '2026-11-01', montant: 100 }], '2026-12-10')
    expect(l[0].enRetard).toBe(100); expect(l[0].prochaineEcheance).toBe('2026-12-01')
  })
  it('totaux', () => {
    const t = totalDecompte(decompte(poses, factures, '2026-12-10'))
    expect(t).toMatchObject({ poses: 4, du: 410, facture: 220, paye: 120, reste: 100, prochaineEcheance: '2026-12-31' })
  })
  it('état de chaque pose', () => {
    const j = '2026-12-10'
    expect(etatPose(poses[0], factures[0], poses, j)).toBe('payee')
    expect(etatPose(poses[1], factures[1], poses, j)).toBe('facture_recue')
    expect(etatPose(poses[1], factures[1], poses, '2027-01-01')).toBe('en_retard')
    expect(etatPose(poses[2], undefined, poses, j)).toBe('appel_envoye')
    expect(etatPose({ ...poses[3], payable_at: 'x' }, undefined, poses, j)).toBe('a_appeler')
    expect(etatPose(poses[3], undefined, poses, j)).toBe('en_attente_photos')
  })
})

describe('referenceVirement', () => {
  it('commence par le n° de facture du technicien', async () => {
    const { referenceVirement } = await import('../../supabase/functions/_shared/factures-tech')
    expect(referenceVirement({ facture: 'F2026-012', plaque: 'hf-155-nq', numero: 'D-26-0091', client: 'SARREA Vincent' })).toBe('F2026-012 · HF-155-NQ · D-26-0091 · SARREA Vincent')
    expect(referenceVirement({ facture: null, plaque: 'AB-123-CD', numero: 'D-1', client: null })).toBe('AB-123-CD · D-1')
  })
})
