// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { PDFDocument, PDFPage } from 'pdf-lib'
import { unzipSync } from 'fflate'

const jpeg = new Uint8Array(readFileSync(process.cwd() + '/src/export/__fixtures__/photo.jpg'))
const sha = createHash('sha256').update(jpeg).digest('hex')
const uploads: { bucket: string; path: string }[] = []
const inserted: Record<string, unknown>[] = []
const downloads: string[] = []

const rows: Record<string, unknown> = {
  dossiers: { id: 'D1', numero: 'D-26-0001', plaque: 'AB-123-CD', vin: 'VF1RFB00X56789012', marque: 'Renault', modele: 'Clio', annee: 2019, statut: 'Posé',
    equipements: { camera_adas: 'oui' }, client_nom: 'Dupont', client_prenom: 'Éloïse', client_email: 'e@x.fr', contexte_sinistre: 'Impact de gravillon sur autoroute',
    calibrage_statut: 'sous_traite', heure_intervention: '14:30:00', client_telephone: '0612345678', assureur: 'AXA', n_sinistre: 'S123', n_contrat: 'C9', date_sinistre: '2026-10-01',
    date_declaration: '2026-10-02', franchise: 150, franchise_offerte: false, technicien_id: 'T1', calibrage_requis: true,
    montant_vitrage: 480, montant_pose: 120, montant_calibrage: 180, montant_accessoires: 0 },
  audit_log: [
    { id: 1, user_id: 'T1', action: 'creation', details: { numero: 'D-26-0001' }, lat: null, lng: null, created_at: '2026-10-09T08:00:00Z' },
    { id: 2, user_id: 'T1', action: 'photo', details: { etape: 'VIN pare-brise', sha256: sha }, lat: 48.85, lng: 2.35, created_at: '2026-10-10T08:05:00Z' }],
  photos: [
    ...['av_face', 'av_vin'].map((k, i) => ({ id: `ph${i}`, step_key: k, step_label: k === 'av_vin' ? 'VIN pare-brise' : 'Véhicule entier de face', user_id: 'T1', plaque: 'AB-123-CD', numero: 'D-26-0001',
      path_original: `D1/ph${i}/original.jpg`, path_stamped: `D1/ph${i}/stamped.jpg`, sha256: sha, device_time: `2026-10-10T08:0${i}:00Z`, server_time: '2026-10-10T09:00:00Z', lat: 48.85, lng: 2.35, accuracy: 6, has_exif: i === 0,
      phase: 'avant', origine: 'technicien', user_agent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1' })),
    // photo déposée par le client : pas d'auteur, pas de GPS, version incrustée absente
    { id: 'ph2', step_key: 'cl_vin', step_label: 'VIN (client)', user_id: null, plaque: 'AB-123-CD', numero: 'D-26-0001', path_original: 'D1/ph2/original.jpg', path_stamped: 'D1/ph2/missing-stamped.jpg',
      sha256: sha, device_time: '2026-10-09T18:00:00Z', server_time: '2026-10-09T18:00:01Z', lat: null, lng: null, accuracy: null, has_exif: false, phase: 'client', origine: 'client', gps_indisponible: true, user_agent: null },
    { id: 'ph3', step_key: 'pe_feuillure', step_label: 'Feuillure à nu', user_id: 'T1', plaque: 'AB-123-CD', numero: 'D-26-0001', path_original: 'D1/ph3/original.jpg', path_stamped: 'D1/ph3/stamped.jpg',
      sha256: sha, device_time: '2026-10-10T09:30:00Z', server_time: '2026-10-10T09:31:00Z', lat: 48.851, lng: 2.351, accuracy: 9, has_exif: true, phase: 'pendant', origine: 'technicien', user_agent: 'Chrome Android' },
  ],
  checklist_items: [
    { step_key: 'av_adas', step_label: 'Caméra ADAS : voyants au tableau de bord', done: true, resultat: 'ok', note: null, done_by: 'T1', done_at: '2026-10-10T08:10:00Z' },
    { step_key: 'av_carrosserie', step_label: 'Carrosserie autour du pare-brise', done: true, resultat: 'ko', note: 'Rayure préexistante côté gauche', photo_id: 'ph1', done_by: 'T1', done_at: '2026-10-10T08:12:00Z' },
    { step_key: 'ap_ultrason', step_label: 'Contrôle ultrason conforme', done: true, resultat: 'ok', note: 'RAS', value: { nom: 'Karim T.', horodatage: '2026-10-10T11:00:00Z' }, done_by: 'T1', done_at: '2026-10-10T11:00:00Z' },
    { step_key: 'ap_etancheite', step_label: 'Test d’étanchéité', done: true, resultat: 'na', note: null, done_by: 'T1', done_at: '2026-10-10T11:05:00Z' },
  ],
  dossier_documents: [{ id: 'doc123456', kind: 'devis', label: 'Devis signé — Éloïse', path: 'D1/doc123456.pdf', sha256: 'f'.repeat(64), mime: 'application/pdf', signed: true, signer_name: 'Éloïse Dupont', signed_at: '2026-10-10T07:00:00Z', numero: null, lat: 48.85, lng: 2.35, created_at: '2026-10-10T07:00:00Z' }],
  profiles: [{ id: 'T1', role: 'technicien', nom: 'karim' }],
  app_settings: [{ key: 'societe', value: { nom: 'Eco Habitat', siren: '123456789', adresse: '1 rue X', tva: 'FR1', forme: 'SAS' } }],
}

vi.mock('../supabase', async () => {
  const { PDFDocument } = await import('pdf-lib')
  const docPdf = await (async () => { const d = await PDFDocument.create(); d.addPage(); d.addPage(); return d.save() })()
  const chain = (table: string) => {
    const q: Record<string, unknown> = {
      select: () => q, eq: () => q, order: () => q,
      single: () => Promise.resolve({ data: rows[table], error: null }),
      insert: (r: Record<string, unknown>) => { inserted.push(r); return Promise.resolve({ error: null }) },
      then: (res: (v: unknown) => void) => res({ data: rows[table], error: null }),
    }
    return q
  }
  return { supabase: {
    from: chain,
    storage: { from: (bucket: string) => ({
      download: (p: string) => { downloads.push(p); if (p.includes('missing')) return Promise.resolve({ data: null, error: { message: 'not found' } }); return Promise.resolve({ data: new Blob([(bucket === 'dossier-docs' ? docPdf : jpeg) as BlobPart], { type: bucket === 'dossier-docs' ? 'application/pdf' : 'image/jpeg' }), error: null, p }) },
      upload: (path: string) => { uploads.push({ bucket, path }); return Promise.resolve({ error: null }) },
    }) } } }
})

import { buildExport } from './exportService'

describe('export dossier assureur', () => {
  it('produit un PDF complet et un ZIP vérifiable', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 192, height: 192, close() {} }))
    const orig = document.createElement.bind(document)
    document.createElement = ((t: string) => t === 'canvas'
      ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: (cb: (b: Blob) => void) => cb(new Blob([jpeg as BlobPart], { type: 'image/jpeg' })) }
      : orig(t)) as typeof document.createElement
    const steps: string[] = []
    const drawn: string[] = []
    const dt = PDFPage.prototype.drawText
    vi.spyOn(PDFPage.prototype, 'drawText').mockImplementation(function (this: PDFPage, t: string, o?: Parameters<typeof dt>[1]) { drawn.push(t); return dt.call(this, t, o) })
    const r = await buildExport('D1', (s) => steps.push(s))

    const pdf = await PDFDocument.load(new Uint8Array(await r.pdf.arrayBuffer()))
    // récap (1 à 2 pages) + 1 page « client » + 1 page « avant » + 1 page « pendant » ; le devis signé (montants) n'est PAS annexé
    expect(pdf.getPageCount()).toBeGreaterThanOrEqual(4)
    expect(pdf.getPageCount()).toBeLessThanOrEqual(6)
    const txt = drawn.join('\n')
    for (const attendu of ['DOSSIER DE REMPLACEMENT DE PARE-BRISE', 'D-26-0001', 'AB-123-CD', 'VF1RFB00X56789012', 'AXA', 'Éloïse Dupont', 'Impact de gravillon sur autoroute',
      'Photos fournies par le client', 'Photos AVANT', 'Photos PENDANT', 'Fournie par le client', 'GPS non disponible', 'Navigateur : Mozilla/5.0', 'Technicien : karim',
      'Voir sur la carte', '[KO] Carrosserie autour du pare-brise', 'Rayure préexistante côté gauche', '[N.A.] Test d’étanchéité', 'Contrôle ultrason conforme', 'Karim T.', 'Requis : sous-traité'])
      expect(txt, attendu).toContain(attendu)
    // jamais de montants ni de franchise dans le PDF assureur ; historique complet absent par défaut
    expect(txt).not.toMatch(/€|Franchise|480|Montants|Chronologie|Résumé de l’historique/i)
    // 4 photos au plus par page de photos
    expect(pdf.getPages().filter((pg) => pg.node.Annots()).length).toBeGreaterThan(0) // liens cartes
    const zip = unzipSync(new Uint8Array(await r.zip.arrayBuffer()))
    const names = Object.keys(zip)
    expect(names.filter((n) => n.includes('photos_originales/'))).toHaveLength(4)
    expect(names.some((n) => n.endsWith('.pdf'))).toBe(true)
    expect(names.some((n) => n.includes('documents/'))).toBe(false) // devis et factures (montants) ne partent pas à l'assureur
    const manifest = new TextDecoder().decode(zip[names.find((n) => n.endsWith('empreintes.txt'))!])
    // chaque ligne du manifeste de photos correspond au fichier réellement présent dans le ZIP
    for (const line of manifest.trim().split('\n').filter((l) => l.includes('photos_originales'))) {
      const [h, f] = line.split('  ')
      expect(createHash('sha256').update(zip[`${r.base}/${f}`]).digest('hex')).toBe(h)
    }
    expect(uploads).toEqual([{ bucket: 'exports', path: expect.stringMatching(/^D1\/.*\.zip$/) }])
    expect(inserted[0]).toMatchObject({ dossier_id: 'D1', filename: `${r.base}.zip` })
    writeFileSync(process.env.OUT_PDF ?? '/dev/null', new Uint8Array(await r.pdf.arrayBuffer()))
    vi.restoreAllMocks()
  })

  it('mode calibreur : uniquement la variante sans GPS, aucun original, aucun document, aucune donnée client ni assurance', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 192, height: 192, close() {} }))
    const orig = document.createElement.bind(document)
    document.createElement = ((t: string) => t === 'canvas'
      ? { width: 0, height: 0, getContext: () => ({ drawImage() {} }), toBlob: (cb: (b: Blob) => void) => cb(new Blob([jpeg as BlobPart], { type: 'image/jpeg' })) }
      : orig(t)) as typeof document.createElement
    inserted.length = 0; downloads.length = 0
    // une photo « VIN » avec variante calibreur, une photo « face » (non utile), un avis d’impôt (jamais)
    const base = rows.photos as Record<string, unknown>[]
    base[1].path_calibreur = 'D1/ph1/calibreur.jpg'
    const r = await buildExport('D1', () => {}, { mode: 'calibreur', note: 'Merci de venir mardi' })
    const zip = unzipSync(new Uint8Array(await r.zip.arrayBuffer()))
    const names = Object.keys(zip)
    expect(r.base).toMatch(/^Calibrage_/)
    expect(names.filter((n) => n.includes('/photos/'))).toHaveLength(1)
    expect(names.some((n) => n.includes('photos_originales') || n.includes('documents/') || n.includes('empreintes'))).toBe(false)
    expect(downloads.every((p) => p.endsWith('calibreur.jpg'))).toBe(true) // jamais original.jpg ni stamped.jpg
    expect(downloads.length).toBeGreaterThan(0)
    const pdf = await PDFDocument.load(new Uint8Array(await r.pdf.arrayBuffer()))
    expect(pdf.getPageCount()).toBeLessThanOrEqual(2)
    expect(inserted[0]).toMatchObject({ kind: 'calibreur', dossier_id: 'D1' })
    writeFileSync(process.env.OUT_PDF_CAL ?? '/dev/null', new Uint8Array(await r.pdf.arrayBuffer()))
    delete base[1].path_calibreur
  })
})

// 17/12/2026 : l'historique du cadeau (attestation, preuves, IBAN, copie jointe) ne part jamais à l'assureur
describe('historiquePourAssureur (17/12/2026)', () => {
  it('écarte cadeau_* et les traces document/document_supprime de type attestation_avantage, garde le reste', async () => {
    const { historiquePourAssureur } = await import('./exportService')
    const e = (id: number, action: string, details: Record<string, unknown> | null) => ({ id, user_id: null, action, details, lat: null, lng: null, created_at: '2026-12-17T10:00:00Z' })
    const audit = [
      e(1, 'creation', { numero: 'D-1' }),
      e(2, 'cadeau_attestation', { version: 1 }),
      e(3, 'cadeau_iban_remplace', { fin: '0189' }),
      e(4, 'document', { type: 'attestation_avantage', sha256: 'a'.repeat(64) }),
      e(5, 'document_supprime', { type: 'attestation_avantage' }),
      e(6, 'document', { type: 'cession', sha256: 'b'.repeat(64) }),
      e(7, 'document_supprime', { type: 'facture' }),
      e(8, 'photo', { type: 'attestation_avantage' }),
      e(9, 'document', null),
    ]
    expect(historiquePourAssureur(audit).map((a: { id: number }) => a.id)).toEqual([1, 6, 7, 8, 9])
  })
})
