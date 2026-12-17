import { describe, expect, it } from 'vitest'
import { PDFDocument } from 'pdf-lib'
import { buildAssureurPdf, checklistGroup, mapUrl, resultLabel, sectionOf, ultrasonAttestation, type ChecklistRow } from './assureurPdf'
import { EMPTY_SOCIETE } from '../documents/pdfKit'
import type { Dossier } from '../dossiers/types'

const row = (o: Partial<ChecklistRow>): ChecklistRow => ({ step_key: 'x', step_label: 'X', done: false, note: null, ...o })

describe('assureurPdf : règles pures', () => {
  it('sectionOf : origine client, phase enregistrée, sinon phase déduite de l’étape', () => {
    expect(sectionOf({ step_key: 'cl_vin', origine: 'client', phase: null })).toBe('client')
    expect(sectionOf({ step_key: 'whatever', phase: 'client' })).toBe('client')
    expect(sectionOf({ step_key: 'cl_carte_grise' })).toBe('client')
    expect(sectionOf({ step_key: 'pe_feuillure', phase: 'pendant' })).toBe('pendant')
    expect(sectionOf({ step_key: 'ap_pose' })).toBe('apres') // anciennes photos sans phase
    expect(sectionOf({ step_key: 'doc_carte_grise' })).toBe('documents')
    expect(sectionOf({ step_key: 'inconnue' })).toBe('documents')
  })
  it('checklistGroup / resultLabel tolèrent n’importe quel modèle et les anciens éléments sans résultat', () => {
    expect(checklistGroup('av_adas')).toBe('AVANT')
    expect(checklistGroup('avant_pluie')).toBe('AVANT')
    expect(checklistGroup('pe_feuillure')).toBe('PENDANT')
    expect(checklistGroup('apres_ultrason')).toBe('APRÈS')
    expect(checklistGroup('p1_garantie')).toBe('AUTRES CONTRÔLES')
    expect(resultLabel(row({ resultat: 'ko' }))).toBe('KO')
    expect(resultLabel(row({ resultat: 'na' }))).toBe('N.A.')
    expect(resultLabel(row({ done: true }))).toBe('OK (validé)')
    expect(resultLabel(row({}))).toBe('Non renseigné')
  })
  it('attestation ultrason : l\'heure du serveur prime sur celle de l\'appareil', () => {
    const a = ultrasonAttestation([row({ step_key: 'ap_ultrason', done: true, resultat: 'ok', value: { nom: 'K', horodatage: '1999-01-01T00:00:00Z', horodatage_serveur: '2026-10-10T11:00:00Z' } })], [], () => 'x')
    expect(a?.when).toBe('2026-10-10T11:00:00Z')
  })
  it('attestation ultrason : élément (nom + horodatage), sinon photo, sinon rien', () => {
    const who = () => 'Marie'
    const a = ultrasonAttestation([row({ step_key: 'ap_ultrason', done: true, resultat: 'ok', value: { nom: 'Karim', horodatage: '2026-10-10T11:00:00Z' } })], [], who)
    expect(a).toMatchObject({ conforme: true, nom: 'Karim', when: '2026-10-10T11:00:00Z' })
    expect(ultrasonAttestation([row({ step_key: 'ap_ultrason', done: true, done_by: 'u', done_at: 'T' })], [], who)).toMatchObject({ nom: 'Marie', when: 'T' })
    expect(ultrasonAttestation([row({ step_key: 'ap_ultrason', done: true, resultat: 'ko' })], [], who)?.conforme).toBe(false)
    expect(ultrasonAttestation([], [{ step_key: 'ap_ultrason_ecran', step_label: 'Écran', device_time: 'D' }], who)).toMatchObject({ when: 'D', nom: null })
    expect(ultrasonAttestation([row({ step_key: 'ap_pose', done: true })], [], who)).toBeNull()
  })
  it('lien carte OpenStreetMap', () => {
    expect(mapUrl(48.85, 2.35)).toBe('https://www.openstreetmap.org/?mlat=48.850000&mlon=2.350000#map=18/48.850000/2.350000')
  })
})

describe('assureurPdf : génération réelle', () => {
  const dossier = { id: 'D1', numero: 'D-26-0002', plaque: '', vin: null, equipements: {}, statut: 'Nouveau' } as unknown as Dossier
  it('dossier presque vide (plaque, client, checklist, photos absents) : PDF valide, sans plantage', async () => {
    const r = await buildAssureurPdf({ d: dossier, societe: EMPTY_SOCIETE, exportedAt: new Date(), who: () => '—', photos: [], checklist: [], docs: [] })
    const pdf = await PDFDocument.load(r.bytes)
    expect(pdf.getPageCount()).toBe(r.pages)
    expect(r.pages).toBeGreaterThanOrEqual(1)
  })
  it('l’historique n’apparaît que sur demande', async () => {
    const audit = [{ id: 1, user_id: 'u', action: 'creation', details: { numero: 'D-26-0002' }, lat: null, lng: null, created_at: '2026-10-10T08:00:00Z' }]
    const sans = await buildAssureurPdf({ d: dossier, societe: EMPTY_SOCIETE, exportedAt: new Date(), who: () => 'x', photos: [], checklist: [], docs: [] })
    const avec = await buildAssureurPdf({ d: dossier, societe: EMPTY_SOCIETE, exportedAt: new Date(), who: () => 'x', photos: [], checklist: [], docs: [], audit })
    expect(avec.bytes.length).toBeGreaterThan(sans.bytes.length)
  })
})
