import { beforeAll, describe, expect, it, vi } from 'vitest'
import { CHAMPS_ATTENDUS, bilan, parseRequest, raisonEchec } from '../../supabase/functions/doc-extract/lib'

let doc: typeof import('./lectureDoc')
beforeAll(async () => { vi.stubEnv('VITE_SUPABASE_URL', 'https://exemple.supabase.co'); vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'x'.repeat(40)); doc = await import('./lectureDoc') })
const U = '11111111-2222-3333-4444-555555555555'

describe('doc-extract : requête', () => {
  it('accepte un dossier et un type connus, refuse le reste', () => {
    expect(parseRequest(JSON.stringify({ dossier_id: U, kind: 'carte_grise' }))).toEqual({ ok: true, dossier: U, kind: 'carte_grise' })
    expect(parseRequest(JSON.stringify({ dossier_id: U, kind: 'attestation' })).ok).toBe(true)
    for (const bad of ['', 'x', '{}', JSON.stringify({ dossier_id: 'pas-un-uuid', kind: 'carte_grise' }), JSON.stringify({ dossier_id: U, kind: 'permis' }), 'a'.repeat(600)]) expect(parseRequest(bad).ok).toBe(false)
  })
})
describe('doc-extract : erreurs OpenAI traduites', () => {
  it('crédit épuisé, débit, clé, modèle, document illisible', () => {
    expect(raisonEchec(429, { error: { code: 'insufficient_quota' } })).toBe('credit')
    expect(raisonEchec(429, { error: { code: 'rate_limit_exceeded' } })).toBe('debit')
    expect(raisonEchec(429, null)).toBe('debit')
    expect(raisonEchec(401, { error: { code: 'invalid_api_key' } })).toBe('cle')
    expect(raisonEchec(404, { error: { code: 'model_not_found' } })).toBe('modele')
    expect(raisonEchec(400, null)).toBe('illisible'); expect(raisonEchec(500, null)).toBe('autre')
  })
})
describe('doc-extract : bilan de lecture', () => {
  it('lus / remplis / déjà saisis / non lus', () => {
    const b = bilan('carte_grise', { plaque: 'AB-123-CD', vin: '', marque: 'Renault', modele: null, annee: 2020, nom: 'Martin' }, ['plaque', 'marque'])
    expect(b.lus).toEqual(['plaque', 'marque', 'annee', 'nom']); expect(b.remplis).toEqual(['plaque', 'marque'])
    expect(b.deja_saisis).toEqual(['annee', 'nom']); expect(b.non_lus).toEqual(['vin', 'modele', 'prenom', 'adresse_carte_grise'])
  })
  it('rien lu : tout est non lu ; attestation : assureur et contrat', () => {
    expect(bilan('carte_grise', null, []).non_lus).toEqual(CHAMPS_ATTENDUS.carte_grise)
    expect(bilan('attestation', { assureur: 'MAIF', n_contrat: '123' }, ['assureur']).remplis).toEqual(['assureur'])
  })
})
describe('état de remplissage du dossier', () => {
  it('champs remplis et manquants, libellés français', () => {
    const e = doc.etatChamps({ plaque: 'AB-123-CD', vin: ' ', marque: 'Renault', annee: 2020 } as never, 'carte_grise')
    expect(e.remplis).toEqual(['Immatriculation', 'Marque', 'Année']); expect(e.manquants).toEqual(['VIN', 'Modèle', 'Nom', 'Prénom'])
    expect(doc.etatChamps({ assureur: 'AXA', n_contrat: null } as never, 'attestation').manquants).toEqual(['N° de contrat'])
    expect(doc.labelChamp('n_contrat')).toBe('N° de contrat')
  })
  it('« lecture en cours » 90 s après l’arrivée, tant que rien n’est rempli', () => {
    const t = Date.parse('2026-11-01T10:00:00Z')
    expect(doc.lectureEnCours('2026-11-01T10:00:00Z', t + 30_000, 0)).toBe(true)
    expect(doc.lectureEnCours('2026-11-01T10:00:00Z', t + 91_000, 0)).toBe(false)
    expect(doc.lectureEnCours('2026-11-01T10:00:00Z', t + 30_000, 2)).toBe(false)
    expect(doc.lectureEnCours(null, t, 0)).toBe(false)
  })
})
