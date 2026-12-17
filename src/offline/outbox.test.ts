// @vitest-environment happy-dom
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const calls: { table: string; row: Record<string, unknown> }[] = []
const uploads: string[] = []
let sessionUid: string | null = 'u1'
const behavior = { upload: () => ({ error: null as null | { message: string } }), insert: () => ({ error: null as null | { code?: string; message: string } }) }

vi.mock('../supabase', () => ({
  supabase: {
    auth: { getSession: async () => ({ data: { session: sessionUid ? { user: { id: sessionUid } } : null } }) },
    from: (table: string) => ({
      upsert: (row: Record<string, unknown>) => { calls.push({ table, row: { ...row } }); return Promise.resolve({ error: null }) },
      insert: (row: Record<string, unknown>) => { calls.push({ table, row: { ...row } }); const r = behavior.insert(); if (r instanceof Error) throw r; return Promise.resolve(r) },
    }),
    storage: { from: () => ({ upload: (p: string) => { uploads.push(p); const r = behavior.upload(); if ((r as unknown) instanceof Error) throw r; return Promise.resolve(r) } }) },
  },
}))
vi.mock('../lib/stamp', () => ({ stampImage: async (b: Blob) => ({ blob: b, width: 10, height: 10 }) }))

import { backoffMs, enqueue, listOps, nextSeq, processOutbox, resetBackoff, type PhotoOp, type ItemOp } from './outbox'
import { db } from './db'

const online = (v: boolean) => Object.defineProperty(navigator, 'onLine', { value: v, configurable: true })
const photo = (id: string, deviceTime: string): PhotoOp => ({ type: 'photo', id, seq: nextSeq(), dossierId: 'D1', attempts: 0, blob: new Blob(['x'], { type: 'image/jpeg' }),
  sha256: 'a'.repeat(64), stepKey: 'av_vin', stepLabel: 'VIN', deviceTime, fix: { lat: 48.8, lng: 2.3, accuracy: 5 }, hasExif: false, plaque: 'AB-123-CD', numero: 'D-26-0001', tsa: null })
const item = (key: string): ItemOp => ({ type: 'item', id: 'i' + key, seq: nextSeq(), dossierId: 'D1', attempts: 0,
  row: { step_key: key, step_label: key, done: true, value: null, note: null, done_by: 'u1', done_at: '2026-10-10T08:00:00.000Z', lat: null, lng: null, accuracy: null } })

beforeEach(async () => {
  sessionUid = 'u1'; calls.length = 0; uploads.length = 0
  behavior.upload = () => ({ error: null }); behavior.insert = () => ({ error: null })
  await (await db()).clear('outbox'); online(true)
})

describe('outbox hors ligne', () => {
  it('hors ligne : rien n\'est envoyé, rien n\'est perdu', async () => {
    online(false)
    await enqueue(photo('p1', '2026-10-10T08:00:00.000Z')); await enqueue(item('p1_x'))
    await processOutbox()
    expect(await listOps()).toHaveLength(2); expect(calls).toHaveLength(0)
  })
  it('retour réseau : envoi dans l\'ordre, avec l\'heure de capture d\'origine', async () => {
    online(false)
    await enqueue(item('a')); await enqueue(photo('p2', '2026-10-10T07:12:34.000Z')); await enqueue(item('b'))
    online(true); await processOutbox()
    expect(await listOps()).toHaveLength(0)
    expect(calls.map((c) => c.table)).toEqual(['checklist_items', 'photos', 'checklist_items'])
    expect(calls[1].row.device_time).toBe('2026-10-10T07:12:34.000Z')
    expect(calls[1].row.sha256).toBe('a'.repeat(64))
  })
  it('coupure réseau en cours d\'envoi : l\'élément reste, sans échec compté', async () => {
    behavior.upload = () => { throw new TypeError('Failed to fetch') }
    await enqueue(photo('p3', '2026-10-10T08:00:00.000Z'))
    await processOutbox()
    const [op] = await listOps(); expect(op.attempts).toBe(0); expect(op.failed).toBeFalsy()
    expect(op.netFails).toBe(1); expect(op.nextAt).toBeGreaterThan(Date.now())   // réessai différé (réseau faible)
    behavior.upload = () => ({ error: null }); uploads.length = 0
    await processOutbox(); expect(uploads).toHaveLength(0); expect(await listOps()).toHaveLength(1)   // pas avant l'échéance…
    await resetBackoff(); await processOutbox()   // …sauf au retour du réseau (événement « online »)
    expect(await listOps()).toHaveLength(0)
  })
  it('réseau faible : délais croissants, plafonnés', () => {
    expect([1, 2, 3, 4].map(backoffMs)).toEqual([4000, 8000, 16000, 32000])
    expect(backoffMs(50)).toBe(300_000)
  })
  it('un élément en attente bloque ceux qui le suivent (la photo part avant l\'élément qui la cite)', async () => {
    behavior.upload = () => { throw new TypeError('Failed to fetch') }
    await enqueue(photo('pa', '2026-10-10T08:00:00.000Z')); await enqueue(item('suite'))
    await processOutbox()
    expect(calls).toHaveLength(0)
    behavior.upload = () => ({ error: null }); await resetBackoff(); await processOutbox()
    expect(calls.map((c) => c.table)).toEqual(['photos', 'checklist_items'])
  })
  it('reprise d\'un envoi partiel : les fichiers déjà partis ne sont pas renvoyés', async () => {
    let n = 0
    behavior.upload = () => (++n === 2 ? { error: { message: 'storage error' } } : { error: null })   // « original » passe, « stamped » échoue
    online(false); await enqueue(photo('pp', '2026-10-10T08:00:00.000Z')); online(true); await processOutbox()
    const [op] = await listOps() as PhotoOp[]; expect(op.uploaded).toEqual(['original']); expect(op.attempts).toBe(1)
    uploads.length = 0; behavior.upload = () => ({ error: null }); await processOutbox()
    expect(uploads.map((u) => u.split('/').pop())).toEqual(['stamped.jpg', 'calibreur.jpg'])
    expect(await listOps()).toHaveLength(0)
  })
  it('métadonnées de preuve envoyées avec la photo : navigateur, GPS et son origine, mode de capture, phase, élément lié', async () => {
    await enqueue({ ...photo('pm', '2026-10-10T08:00:00.000Z'), userAgent: 'UA-test', gpsSource: 'exif', captureMode: 'galerie', phase: 'avant', checklistItem: 'av_pluie' })
    await processOutbox()
    expect(calls[0].row).toMatchObject({ user_agent: 'UA-test', gps_indisponible: false, gps_source: 'exif', capture_mode: 'galerie', phase: 'avant', checklist_item: 'av_pluie', sha256: 'a'.repeat(64) })
    calls.length = 0
    await enqueue({ ...photo('pn', '2026-10-10T08:00:00.000Z'), fix: null }); await processOutbox()
    expect(calls[0].row).toMatchObject({ gps_indisponible: true, gps_source: null, lat: null })
  })
  it('base pas encore à jour (colonne inconnue) : réessai sans cette colonne, rien n\'est bloqué', async () => {
    let first = true
    behavior.insert = () => { if (first) { first = false; return { error: { code: 'PGRST204', message: "Could not find the 'gps_source' column of 'photos' in the schema cache" } } } return { error: null } }
    await enqueue(photo('pq', '2026-10-10T08:00:00.000Z')); await processOutbox()
    expect(await listOps()).toHaveLength(0)
    expect(calls).toHaveLength(2); expect('gps_source' in calls[0].row).toBe(true); expect('gps_source' in calls[1].row).toBe(false)
  })
  it('reprise après échec partiel : fichier déjà envoyé et ligne déjà insérée = succès, pas de doublon', async () => {
    behavior.insert = () => ({ error: { message: 'boom' } })
    await enqueue(photo('p4', '2026-10-10T08:00:00.000Z')); await processOutbox()
    expect((await listOps())[0].attempts).toBeGreaterThanOrEqual(1)
    behavior.upload = () => ({ error: { message: 'The resource already exists' } })
    behavior.insert = () => ({ error: { code: '23505', message: 'duplicate key' } })
    await processOutbox()
    expect(await listOps()).toHaveLength(0)
  })
  it('erreur permanente : marquée en échec après 5 essais, mais conservée', async () => {
    behavior.insert = () => ({ error: { code: '42501', message: 'RLS' } })
    await enqueue(photo('p5', '2026-10-10T08:00:00.000Z'))
    for (let i = 0; i < 6; i++) await processOutbox()
    const [op] = await listOps(); expect(op.failed).toBe(true); expect(op.attempts).toBe(5)
  })
  it('un autre compte connecté sur le même appareil ne rejoue pas les éléments de u1', async () => {
    online(false); await enqueue(photo('p7', '2026-10-10T08:00:00.000Z')); await enqueue(item('mine'))
    sessionUid = 'u2'; online(true); await processOutbox()
    expect(calls).toHaveLength(0)
    expect((await listOps()).map((o) => o.uid)).toEqual(['u1', 'u1'])
    sessionUid = 'u1'; await processOutbox()
    expect(await listOps()).toHaveLength(0); expect(calls.length).toBe(2)
  })
  it('sans session : rien n\'est envoyé et rien n\'est marqué en échec', async () => {
    online(false); await enqueue(photo('p8', '2026-10-10T08:00:00.000Z'))
    sessionUid = null; online(true)
    for (let i = 0; i < 7; i++) await processOutbox()
    const [op] = await listOps(); expect(op.attempts).toBe(0); expect(op.failed).toBeFalsy(); expect(calls).toHaveLength(0)
  })
  it('session expirée (JWT) : mise en pause sans compter d\'échec, repart après reconnexion', async () => {
    behavior.insert = () => ({ error: { message: 'JWT expired', code: 'PGRST301' } })
    online(false); await enqueue(photo('p9', '2026-10-10T08:00:00.000Z')); online(true)
    for (let i = 0; i < 7; i++) await processOutbox()
    const [op] = await listOps(); expect(op.attempts).toBe(0); expect(op.failed).toBeFalsy()
  })
})
