import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Agent F (QA) : recherche active de contournements, toutes migrations 18 à 26 appliquées.
const ADMIN = '00000000-0000-0000-0000-00000000f0a1'
const OP = '00000000-0000-0000-0000-00000000f0d1'
const T1 = '00000000-0000-0000-0000-00000000f0b1'
const T2 = '00000000-0000-0000-0000-00000000f0b2'
const SHA = 'e'.repeat(64)
let db: PGlite
let d1: string, d2: string
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const rows = async (q: string, p: unknown[] = []) => (await db.query<Record<string, unknown>>(q, p)).rows
const denied = /permission denied|row-level security|accès refusé|réservé|illisible|n'existe pas|does not exist|violates/i

async function mkDossier(tech: string, statut = 'Avant pose') {
  await asSuper(db)
  const id = (await rows(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, n_contrat, montant_vitrage, franchise, client_nom, client_email)
    values ('QA-123-QA', $1, $2, now(), 'AXA', 'CONTRAT-SECRET', 480, 150, 'Client QA', 'qa@client.fr') returning id`, [tech, statut]))[0].id as string
  return id
}
async function mkPhoto(d: string, stepKey: string, origine = 'technicien') {
  await asSuper(db)
  const id = randomUUID(), base = `${d}/${id}`
  await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time, origine)
    values ($1, $2, $3, $3, null, 'QA-123-QA', 'D-QA', $4, $5, $6, now(), $7)`, [id, d, stepKey, `${base}/original.jpg`, `${base}/stamped.jpg`, SHA, origine])
    .catch(async () => db.query(`insert into public.photos (id, dossier_id, step_key, step_label, user_id, plaque, numero, path_original, path_stamped, sha256, device_time)
    values ($1, $2, $3, $3, $7, 'QA-123-QA', 'D-QA', $4, $5, $6, now())`, [id, d, stepKey, `${base}/original.jpg`, `${base}/stamped.jpg`, SHA, T1]))
  await db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1), ('photos', $2)`, [`${base}/original.jpg`, `${base}/stamped.jpg`])
  return { id, base }
}

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, m] of [[ADMIN, 'a'], [OP, 'o'], [T1, 't1'], [T2, 't2']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${m}@qa.fr`])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
  d1 = await mkDossier(T1); d2 = await mkDossier(T2)
})

describe('QA : inventaire des droits (toutes migrations)', () => {
  it('aucune table, vue ni fonction n\'est accessible à anon', async () => {
    await asSuper(db)
    const t = await rows(`select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname in ('public','storage') and c.relkind in ('r','v')
      and (has_table_privilege('anon', c.oid, 'select') or has_table_privilege('anon', c.oid, 'insert') or has_table_privilege('anon', c.oid, 'update') or has_table_privilege('anon', c.oid, 'delete'))`)
    // storage.objects est une table de test (le stub donne tout à authenticated seulement)
    expect(t.map((r) => r.relname)).toEqual([])
    const f = await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute')`)
    expect(f.map((r) => r.proname)).toEqual([])
  })
  it('toute table publique a la sécurité par ligne ; une table sans policy est fermée (jamais ouverte)', async () => {
    const noRls = await rows(`select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`)
    expect(noRls).toEqual([])
    for (const t of ['doc_counters', 'portal_rate', 'client_photo_reviews']) {
      await as(db, OP); expect((await rows(`select * from public.${t}`).catch(() => [])).length).toBe(0)
    }
  })
  it('toute fonction SECURITY DEFINER fige son search_path ; le service du portail n\'est appelable que par service_role', async () => {
    await asSuper(db)
    expect(await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')`)).toEqual([])
    const px = await rows(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname like 'portal\\_%'
      and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('anon', p.oid, 'execute'))`)
    expect(px).toEqual([])
  })
})

describe('QA : technicien', () => {
  it('ne voit ni assureur, ni contrat, ni montants, ni email, ni statut brut', async () => {
    await as(db, T1)
    const r = (await rows(`select * from public.dossiers_tech where id = $1`, [d1]))[0]
    expect(r).toBeTruthy()
    const dump = JSON.stringify(r)
    expect(dump).not.toMatch(/AXA|CONTRAT-SECRET|480|qa@client/)
    expect(Object.keys(r)).not.toEqual(expect.arrayContaining(['statut', 'assureur', 'n_contrat', 'montant_vitrage', 'client_email', 'total_assureur']))
    expect(await rows(`select id from public.dossiers`)).toHaveLength(0)
  })
  it('ne lit pas le dossier d\'un autre technicien (vue, photos, checklist, fichiers) et ne peut pas y écrire', async () => {
    const p2 = await mkPhoto(d2, 'av_face')
    await asSuper(db)
    await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, done_by) values ($1, 'x_item', 'x', true, $2)`, [d2, T2])
    await as(db, T1)
    expect(await rows(`select id from public.dossiers_tech where id = $1`, [d2])).toHaveLength(0)
    expect(await rows(`select id from public.photos where dossier_id = $1`, [d2])).toHaveLength(0)
    expect(await rows(`select id from public.checklist_items where dossier_id = $1`, [d2])).toHaveLength(0)
    expect(await rows(`select name from storage.objects where bucket_id = 'photos' and name like $1`, [`${p2.base}%`])).toHaveLength(0)
    const pid = randomUUID()
    expect(await fails(db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time)
      values ($1, $2, 'av_face', 'x', 'X', 'X', $3, $4, $5, now())`, [pid, d2, `${d2}/${pid}/original.jpg`, `${d2}/${pid}/stamped.jpg`, SHA]))).toMatch(denied)
    expect(await fails(db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [`${d2}/${randomUUID()}/original.jpg`]))).toMatch(denied)
    for (const sql of [`select public.tech_mark('${d2}', true, null)`, `select public.advance_status('${d2}', 'Pendant pose')`, `select public.set_calibration('${d2}', 'calibre')`]) {
      expect(await fails(db.query(sql))).toMatch(denied)
    }
    expect(await rows(`select public.doc_kinds('${d2}') as k`)).toEqual([{ k: [] }])
  })
  it('ne touche ni aux jetons client, ni au pré-diagnostic, ni aux profils, ni aux rôles, ni au journal', async () => {
    await as(db, T1)
    const tok = await rows(`select * from public.client_tokens`).catch(() => [])
    expect(tok).toHaveLength(0)
    expect(await fails(db.query(`insert into public.client_tokens (dossier_id, token_hash, expires_at) values ($1, $2, now() + interval '1 day')`, [d1, 'a'.repeat(64)]))).toMatch(denied)
    for (const sql of [`select public.issue_client_token('${d1}', '${'b'.repeat(64)}', 7)`, `select public.review_client_photo('${d1}', 'cl_vin', 'valide', null)`,
      `select public.client_completude('${d1}')`, `select public.mark_client_token_sent('${randomUUID()}', 'email')`, `select public.revoke_client_token('${randomUUID()}')`,
      `select public.force_status('${d1}', 'Clos', 'test de contournement')`, `select public.purge_audit('${randomUUID()}')`]) {
      expect(await fails(db.query(sql)), sql).toMatch(denied)
    }
    expect(await rows(`select id from public.audit_log`)).toHaveLength(0)
    await db.query(`update public.profiles set role = 'admin', active = true where id = $1`, [T1]).catch(() => undefined)
    await db.query(`update public.profiles set role_key = 'admin' where id = $1`, [T1]).catch(() => undefined)
    await db.query(`insert into public.roles (key, label, base, permissions) values ('pirate', 'Pirate', 'admin', '{dossiers}')`).catch(() => undefined)
    await asSuper(db)
    expect((await rows(`select role, role_key from public.profiles where id = $1`, [T1]))[0]).toMatchObject({ role: 'technicien' })
    expect(await rows(`select key from public.roles where key = 'pirate'`)).toHaveLength(0)
  })
  it('ne lit ni le mémo d\'assurance, ni l\'attestation, ni leurs fichiers (même sur son dossier)', async () => {
    const memo = await mkPhoto(d1, 'cl_memo_assurance', 'client'), att = await mkPhoto(d1, 'doc_attestation'), ok = await mkPhoto(d1, 'av_face')
    await as(db, T1)
    const seen = (await rows(`select step_key from public.photos where dossier_id = $1`, [d1])).map((r) => r.step_key)
    expect(seen).toContain('av_face'); expect(seen).not.toContain('cl_memo_assurance'); expect(seen).not.toContain('doc_attestation')
    const files = (await rows(`select name from storage.objects where bucket_id = 'photos'`)).map((r) => String(r.name))
    expect(files.some((n) => n.startsWith(ok.base))).toBe(true)
    expect(files.some((n) => n.startsWith(memo.base) || n.startsWith(att.base))).toBe(false)
  })
  it('ne lit aucun document du dossier (hors catégories sans nom) et n\'en dépose pas', async () => {
    await asSuper(db)
    await db.query(`insert into public.dossier_documents (dossier_id, kind, label, path) values ($1, 'devis', 'devis secret', $2)`, [d1, `${d1}/${randomUUID()}.pdf`])
    await as(db, T1)
    expect(await rows(`select * from public.dossier_documents`)).toHaveLength(0)
    expect(JSON.stringify(await rows(`select public.doc_kinds('${d1}') as k`))).not.toMatch(/secret/)
    expect(await fails(db.query(`insert into public.dossier_documents (dossier_id, kind, label, path, created_by) values ($1, 'autre', 'x', $2, $3)`, [d1, `${d1}/${randomUUID()}.pdf`, T1]))).toMatch(denied)
  })
})

describe('QA : opérateur', () => {
  it('ne force pas, ne supprime pas de dossier, ne lit pas le journal, ne gère ni comptes ni rôles', async () => {
    await as(db, OP)
    expect(await fails(db.query(`select public.force_status('${d1}', 'Clos', 'je force')`))).toMatch(/super administrateur/i)
    expect(await fails(db.query(`update public.dossiers set statut = 'Clos' where id = $1`, [d1]))).toBeTruthy()
    await db.query(`delete from public.dossiers where id = $1`, [d1]).catch(() => undefined)
    expect(await rows(`select id from public.audit_log`)).toHaveLength(0)
    await db.query(`update public.profiles set role = 'admin' where id = $1`, [OP]).catch(() => undefined)
    await db.query(`update public.profiles set role = 'admin' where id = $1`, [T2]).catch(() => undefined)
    await db.query(`insert into public.roles (key, label, base, permissions) values ('pirate', 'Pirate', 'admin', '{dossiers}')`).catch(() => undefined)
    await db.query(`update public.roles set permissions = '{}' where key = 'admin'`).catch(() => undefined)
    await asSuper(db)
    expect((await rows(`select role from public.profiles where id in ($1, $2)`, [OP, T2])).map((r) => r.role)).toEqual(expect.not.arrayContaining(['admin']))
    expect(await rows(`select key from public.roles where key = 'pirate'`)).toHaveLength(0)
    expect(await rows(`select id from public.dossiers where id = $1`, [d1])).toHaveLength(1)
    expect((await rows(`select statut from public.dossiers where id = $1`, [d1]))[0].statut).toBe('Avant pose')
  })
  it('opérateur : le journal ne contient pas de tentative réussie', async () => {
    await asSuper(db)
    expect(await rows(`select id from public.audit_log where action = 'statut_force'`)).toHaveLength(0)
  })
})

describe('QA : super administrateur et journal', () => {
  it('le forçage exige un motif, laisse avant / après / motif, et le journal reste immuable même pour lui', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.force_status('${d1}', 'Planifié', '  ')`))).toMatch(/motif/i)
    await db.query(`select public.force_status('${d1}', 'Planifié', 'Correction demandée par le client')`)
    const a = (await rows(`select * from public.audit_log where dossier_id = $1 and action = 'statut_force'`, [d1]))[0]
    expect(a).toMatchObject({ statut_avant: 'Avant pose', statut_apres: 'Planifié', motif: 'Correction demandée par le client' })
    expect(await fails(db.query(`update public.audit_log set motif = 'x' where id = $1`, [a.id]))).toMatch(denied)
    expect(await fails(db.query(`delete from public.audit_log where id = $1`, [a.id]))).toMatch(denied)
    expect(await fails(db.query(`truncate public.audit_log`))).toMatch(denied)
    expect(await fails(db.query(`insert into public.audit_log (action) values ('faux')`))).toMatch(denied)
    await asSuper(db)   // même le propriétaire de la base : trigger
    expect(await fails(db.query(`update public.audit_log set motif = 'x' where id = $1`, [a.id]))).toMatch(/lecture seule/)
    expect(await fails(db.query(`delete from public.audit_log where id = $1`, [a.id]))).toMatch(/lecture seule/)
  })
})
