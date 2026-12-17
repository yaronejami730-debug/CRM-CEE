import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'
import tech from '../checklist/tech.json'
import { PHOTO_STEPS, requiredKeys } from '../dossiers/photoSteps'

// Lot B : preuves photo alignées sur la liste de l'application, checklist technicien, ultrason, calibrage, métadonnées de capture, retour arrière.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const HEX = 'c'.repeat(64)
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')

async function dossier(cam: 'oui' | 'non') {
  await asSuper(db)
  return (await one<{ id: string }>(
    `insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, equipements) values ('AA-111-AA', $1, now(), $2::jsonb) returning id`,
    [T1, JSON.stringify({ camera_adas: cam })])).id
}
// photo insérée en direct (hors RLS) : sert à vérifier la liste, pas les droits
async function rawPhoto(d: string, key: string) {
  await asSuper(db)
  const id = randomUUID()
  await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, user_id)
    values ($1::uuid, $2::uuid, $3, $3, 'x', 'x', $4, $5, $6, now(), $7)`, [id, d, key, `${d}/${id}/original.jpg`, `${d}/${id}/stamped.jpg`, HEX, T1])
  return id
}
// photo prise par le technicien (RLS et déclencheurs du serveur)
async function techPhoto(d: string, key: string, extra: Record<string, unknown> = {}) {
  const id = randomUUID(); await as(db, T1)
  await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, gps_source, capture_mode, phase, checklist_item)
    values ($1::uuid, $2::uuid, $3, $3, 'x', 'x', $4, $5, $6, now(), $7, $8, $9, $10)`,
  [id, d, key, `${d}/${id}/original.jpg`, `${d}/${id}/stamped.jpg`, HEX, extra.gps ?? null, extra.mode ?? null, extra.phase ?? null, extra.item ?? null])
  return id
}
const has = async (d: string, phase: string) => (await one<{ ok: boolean }>(`select public.tech_has_photos($1, $2) ok`, [d, phase])).ok
const item = async (d: string, key: string, value: unknown, extra: { resultat?: string; photo?: string } = {}) => {
  await as(db, T1)
  return db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, value, resultat, photo_id) values ($1, $2, $2, true, $3::jsonb, $4, $5)`,
    [d, key, value == null ? null : JSON.stringify(value), extra.resultat ?? null, extra.photo ?? null])
}

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(sql('46_photos_avant.sql'))
  await db.exec(sql('49_photos_essentielles.sql'))   // photos essentielles
  await db.exec(sql('51_modele_technicien_allege.sql'))   // modèle allégé
  await db.exec(sql('57_checklist_3_photos.sql'))   // 3 photos, 3 questions
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [T1, 't@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
})

describe('photos obligatoires : l\'application et le serveur parlent de la même liste', () => {
  for (const cam of ['non', 'oui'] as const) for (const phase of ['avant', 'pendant', 'apres'] as const) {
    it(`${phase}, caméra ${cam} : la liste de l'application suffit, et chaque photo manquante bloque`, async () => {
      const keys = requiredKeys({ equipements: { camera_adas: cam } }, phase)
      expect(keys.length).toBeGreaterThanOrEqual(1)
      const d = await dossier(cam)
      expect(await has(d, phase)).toBe(false)
      const ids = new Map<string, string>()
      for (const k of keys) ids.set(k, await rawPhoto(d, k))
      expect(await has(d, phase)).toBe(true)
      for (const k of keys) {   // en retirer une seule suffit à bloquer
        await asSuper(db); await db.exec('alter table public.photos disable trigger photos_no_update')
        await db.query(`delete from public.photos where id = $1`, [ids.get(k)])
        expect(await has(d, phase), `sans ${k}`).toBe(false)
        ids.set(k, await rawPhoto(d, k))
      }
      expect(await has(d, phase)).toBe(true)
    })
  }
  it('les photos facultatives et les anciennes prises de vue ne comptent pas', async () => {
    const d = await dossier('non')
    for (const k of PHOTO_STEPS.filter((s) => !s.required && !s.who && s.phase !== 'Documents').map((s) => s.key)) await rawPhoto(d, k)
    expect(await has(d, 'avant')).toBe(false); expect(await has(d, 'apres')).toBe(false)
  })
})

describe('modèle de checklist', () => {
  it('le modèle actif est celui de l\'application (tech.json) ; l\'ancien modèle est conservé, désactivé', async () => {
    await asSuper(db)
    const act = (await db.query<{ name: string; config: unknown }>(`select name, config from public.checklist_templates where active`)).rows
    expect(act).toHaveLength(1); expect(act[0].config).toEqual(tech); expect(act[0].name).toMatch(/technicien/i)
    const old = (await db.query<{ active: boolean }>(`select active from public.checklist_templates where not active`)).rows
    expect(old.length).toBeGreaterThanOrEqual(2)
  })
  it('le technicien lit le modèle actif, rien d\'autre', async () => {
    await as(db, T1)
    const rows = (await db.query<{ active: boolean }>(`select active from public.checklist_templates`)).rows
    expect(rows).toHaveLength(1); expect(rows[0].active).toBe(true)
  })
  it('rejouable : relancer la migration ne duplique rien', async () => {
    await asSuper(db); await db.exec(sql('51_modele_technicien_allege.sql'))
    expect((await one<{ n: number }>(`select count(*)::int n from public.checklist_templates where config = $1::jsonb`, [JSON.stringify(tech)])).n).toBe(1)
    expect((await one<{ n: number }>(`select count(*)::int n from public.checklist_templates where active`)).n).toBe(1)
  })
})

describe('contrôles du technicien', () => {
  it('KO sans photo refusé par le serveur ; avec la photo du dossier, accepté ; OK et N.A. sans photo', async () => {
    const d = await dossier('non'), other = await dossier('non')
    expect(await fails(item(d, 'av_pluie', null, { resultat: 'ko' }))).toMatch(/photo est obligatoire/)
    const foreign = await rawPhoto(other, 'ck_av_pluie')
    expect(await fails(item(d, 'av_pluie', null, { resultat: 'ko', photo: foreign }))).toMatch(/Photo invalide/)
    const p = await techPhoto(d, 'ck_av_pluie', { phase: 'avant', item: 'av_pluie' })
    await item(d, 'av_pluie', null, { resultat: 'ko', photo: p })
    await item(d, 'av_hud', null, { resultat: 'na' }); await item(d, 'av_essuie', null, { resultat: 'ok' })
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from public.checklist_items where dossier_id = $1`, [d])).n).toBe(3)
  })
  it('ultrason : plus d\'attestation ni de photo exigées (réponse OK / KO du technicien) ; l\'ancien mode reste accepté', async () => {
    const d = await dossier('non')
    await item(d, 'ap_ultrason', null)   // modèle allégé (étape 51) : le contrôle est une réponse, la base ne demande rien de plus
    const d2 = await dossier('non')
    await item(d2, 'ap_ultrason', { attestation: true, nom: 'Karim B.', horodatage: '1999-01-01T00:00:00Z' })   // l'ancien mode reste accepté
  })
  it('calibrage ADAS : le choix du technicien met à jour le dossier, un choix inconnu est refusé', async () => {
    const d = await dossier('oui')
    expect(await fails(item(d, 'ap_calibrage_adas', { statut: 'peut-etre' }))).toMatch(/choix invalide/)
    await item(d, 'ap_calibrage_adas', { statut: 'sous_traite' })
    await asSuper(db)
    expect((await one<{ s: string }>(`select calibrage_statut s from public.dossiers where id = $1`, [d])).s).toBe('sous_traite')
    await as(db, T1)   // il reste en lecture seule sur le dossier lui-même
    const r = await db.query(`update public.dossiers set calibrage_statut = 'realise' where id = $1`, [d]).catch(() => null)
    expect(r?.affectedRows ?? 0).toBe(0)
    await asSuper(db); expect((await one<{ s: string }>(`select calibrage_statut s from public.dossiers where id = $1`, [d])).s).toBe('sous_traite')
  })
  it('le technicien ne peut pas répondre à la place du calibreur (étape p4_calibrage de l\'ancien modèle)', async () => {
    const d = await dossier('oui')
    expect(await fails(item(d, 'p4_calibrage', null))).toMatch(/réservée au calibreur/)
  })
})

describe('métadonnées de capture', () => {
  it('origine du GPS et mode de capture enregistrés ; valeurs inconnues refusées ; « GPS non disponible » imposé par le serveur', async () => {
    const d = await dossier('non')
    const a = await techPhoto(d, 'av_face', { gps: 'exif', mode: 'galerie', phase: 'avant' })
    await asSuper(db)
    const r = await one<{ gps_source: string; capture_mode: string; gps_indisponible: boolean; phase: string; origine: string }>(`select gps_source, capture_mode, gps_indisponible, phase, origine from public.photos where id = $1`, [a])
    expect(r).toMatchObject({ gps_source: 'exif', capture_mode: 'galerie', gps_indisponible: true, phase: 'avant', origine: 'technicien' })   // pas de lat/lng : indisponible
    expect(await fails(techPhoto(d, 'av_face', { gps: 'satellite' }))).toMatch(/photos_gps_source_chk|violates/)
    expect(await fails(techPhoto(d, 'av_face', { mode: 'scanner' }))).toMatch(/photos_capture_mode_chk|violates/)
  })
})

describe('retour arrière', () => {
  it('down : ancienne liste de photos, ancien modèle réactivé, rien de supprimé ; puis up de nouveau', async () => {
    await asSuper(db)
    const before = (await one<{ n: number }>(`select count(*)::int n from public.photos`)).n
    await db.exec(sql('down/51_modele_technicien_allege.down.sql'))
    await db.exec(sql('down/23_checklist_tech.down.sql')); await db.exec(sql('down/23_checklist_tech.down.sql'))   // rejouable
    expect((await one<{ n: number }>(`select count(*)::int n from public.photos`)).n).toBe(before)
    expect((await db.query(`select 1 from information_schema.columns where table_name = 'photos' and column_name in ('gps_source', 'capture_mode')`)).rows).toHaveLength(0)
    const act = (await db.query<{ name: string }>(`select name from public.checklist_templates where active`)).rows
    expect(act).toHaveLength(1); expect(act[0].name).not.toMatch(/technicien \(/)
    expect((await db.query(`select 1 from public.checklist_templates where name like 'Modèle technicien (%'`)).rows).toHaveLength(1)   // conservé
    const d = await dossier('non')
    for (const k of ['av_face', 'av_vin', 'av_dommage_large', 'av_dommage_zoom', 'av_carrosserie']) await rawPhoto(d, k)
    expect(await has(d, 'avant')).toBe(true)   // ancienne règle
    await db.exec(sql('23_checklist_tech.sql'))
    expect(await has(d, 'avant')).toBe(false)  // nouvelle règle
    expect((await one<{ name: string }>(`select name from public.checklist_templates where active`)).name).toMatch(/technicien/i)
    expect((await db.query(`select 1 from public.checklist_templates where name like 'Modèle technicien (%'`)).rows).toHaveLength(1)   // pas de doublon
  })
})
