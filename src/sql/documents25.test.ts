import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Lot D : documents réservés à l'interne. Le technicien ne lit ni n'écrit rien ; il ne voit que quelles catégories existent.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const OP = '00000000-0000-0000-0000-0000000000d1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const T2 = '00000000-0000-0000-0000-0000000000b2'
const CAL = '00000000-0000-0000-0000-0000000000c1'
const HEX = 'c'.repeat(64)
let db: PGlite, d: string, dOther: string, calContact: string
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const count = async (q: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${q}`)).rows[0].n

async function dossier(tech: string, extra = '') {
  await asSuper(db)
  return (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, statut, calibrage_requis, calibreur_id ${extra ? ', sent_to_calibreur_at' : ''})
    values ('AA-111-AA', $1, now(), 'Planifié', ${extra ? 'true, $2, now()' : 'false, null'}) returning id`, extra ? [tech, calContact] : [tech])).id
}
async function doc(who: string, dossierId: string, kind: string, over: { source?: string | null; numero?: string | null; label?: string } = {}) {
  const id = randomUUID(); await as(db, who)
  await db.query(`insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, source, numero, created_by)
    values ($1::uuid, $2::uuid, $3, $4, $5, $6, $7, $8, $9::uuid)`, [id, dossierId, kind, over.label ?? 'Document reçu', `${dossierId}/${id}.pdf`, HEX, over.source === undefined ? 'reseauglass' : over.source, over.numero ?? null, who])
  return id
}
async function photo(who: string, dossierId: string, step: string) {
  const id = randomUUID(); await as(db, who)
  const base = `${dossierId}/${id}`
  await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, path_calibreur, sha256, device_time)
    values ($1::uuid, $2::uuid, $3, $3, 'x', 'x', $4, $5, $6, $7, now())`, [id, dossierId, step, `${base}/original.jpg`, `${base}/stamped.jpg`, `${base}/calibreur.jpg`, HEX])
  return base
}

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [OP, 'o@x.fr'], [T1, 't1@x.fr'], [T2, 't2@x.fr'], [CAL, 'c@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
  calContact = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal', 'A', 'Calibreur') returning id`)).id
  await db.query(`update public.profiles set role = 'calibreur', contact_id = $2 where id = $1`, [CAL, calContact])
  d = await dossier(T1, 'cal'); dOther = await dossier(T2)
})

describe('documents : interne seulement', () => {
  it('l\'interne dépose les 7 catégories reçues, avec source, nom, auteur et date', async () => {
    for (const [i, kind] of ['devis', 'facture', 'ordre_reparation', 'cession', 'signe_electroniquement', 'pv_livraison', 'autre'].entries())
      await doc(i % 2 ? OP : ADMIN, d, kind, { source: i % 3 === 0 ? 'glassconnect' : 'reseauglass', label: `Reçu ${kind}` })
    await as(db, OP)
    const r = (await db.query<{ kind: string; source: string; created_by: string; created_at: string }>(`select kind, source, created_by, created_at from public.dossier_documents where dossier_id = $1`, [d])).rows
    expect(r.map((x) => x.kind).sort()).toEqual(['autre', 'cession', 'devis', 'facture', 'ordre_reparation', 'pv_livraison', 'signe_electroniquement'])
    for (const x of r) { expect(['reseauglass', 'glassconnect']).toContain(x.source); expect(x.created_by).toBeTruthy(); expect(x.created_at).toBeTruthy() }
    expect(await fails(doc(OP, d, 'autre', { source: 'inconnue' }))).toMatch(/violates check|source/i)
    expect(await fails(doc(OP, d, 'inconnu'))).toMatch(/violates check|kind/i)
  })
  it('le technicien ne lit AUCUNE ligne de document, ne peut pas en déposer, ni lire un fichier', async () => {
    await as(db, T1)
    expect(await count('public.dossier_documents')).toBe(0)
    expect(await fails(doc(T1, d, 'autre'))).toMatch(/row-level security/)
    expect(await fails(doc(T1, d, 'cession'))).toMatch(/row-level security/)
    await asSuper(db)
    await db.query(`insert into storage.objects (bucket_id, name) select 'dossier-docs', path from public.dossier_documents where dossier_id = $1`, [d])
    await as(db, T1); expect(await count(`storage.objects where bucket_id = 'dossier-docs'`)).toBe(0)
    expect(await fails(db.query(`insert into storage.objects (bucket_id, name) values ('dossier-docs', $1)`, [`${d}/${randomUUID()}.pdf`]))).toMatch(/row-level security/)
    await as(db, OP); expect(await count(`storage.objects where bucket_id = 'dossier-docs'`)).toBeGreaterThan(0)
    await db.query(`insert into storage.objects (bucket_id, name) values ('dossier-docs', $1)`, [`${d}/${randomUUID()}.pdf`])
  })
  it('doc_kinds : le technicien ne reçoit que les catégories de SON dossier, sans nom ni fichier ni auteur, sans la facture', async () => {
    await as(db, T1)
    const r = (await one<{ r: Record<string, unknown>[] }>(`select public.doc_kinds($1) r`, [d])).r
    expect(r.map((x) => x.kind).sort()).toEqual(['autre', 'cession', 'devis', 'ordre_reparation', 'pv_livraison', 'signe_electroniquement'])
    for (const x of r) expect(Object.keys(x).sort()).toEqual(['kind', 'signed'])
    await doc(ADMIN, dOther, 'devis')
    await as(db, T1); expect((await one<{ r: unknown[] }>(`select public.doc_kinds($1) r`, [dOther])).r).toHaveLength(0)
    await as(db, null); expect(await fails(db.query(`select public.doc_kinds($1)`, [d]))).toMatch(/permission denied/)
  })
  it('suppression : l\'interne supprime ses dépôts (facture reçue comprise) ; une facture ÉMISE reste intouchable ; le technicien ne supprime rien', async () => {
    const f = await doc(OP, d, 'facture', { label: 'Facture reçue 2' })   // plusieurs factures reçues sont possibles
    await as(db, T1); expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [f])).rows).toHaveLength(0)
    await as(db, OP); expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [f])).rows).toHaveLength(1)
    await as(db, ADMIN)
    const inv = (await one<{ r: { id: string; numero: string } }>(`select public.issue_invoice($1) r`, [d])).r   // l'émission ignore les factures déposées
    expect(inv.numero).toMatch(/^F-\d{4}-0001$/)
    expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [inv.id])).rows).toHaveLength(0)
    await as(db, OP); expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [inv.id])).rows).toHaveLength(0)
    expect(await count(`public.dossier_documents where id = '${inv.id}'`)).toBe(0)   // l'opérateur ne voit pas non plus la facture émise
    await as(db, ADMIN); expect(await count(`public.dossier_documents where id = '${inv.id}'`)).toBe(1)
  })
  it('le journal trace le dépôt et la suppression', async () => {
    await as(db, ADMIN)
    const a = (await db.query<{ action: string }>(`select action from public.audit_log where dossier_id = $1`, [d])).rows.map((r) => r.action)
    expect(a).toEqual(expect.arrayContaining(['document', 'document_supprime']))
  })
})

describe('photo de l\'attestation d\'assurance', () => {
  it('visible de l\'interne, invisible du technicien et du calibreur (ligne ET fichiers)', async () => {
    const base = await photo(T1, d, 'doc_attestation'); await photo(T1, d, 'doc_carte_grise')
    await asSuper(db)
    await db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1), ('photos', $2)`, [`${base}/original.jpg`, `${base}/stamped.jpg`])
    await as(db, T1)
    expect(await count(`public.photos where step_key = 'doc_attestation'`)).toBe(0)
    expect(await count(`public.photos where step_key = 'doc_carte_grise'`)).toBe(1)
    expect(await count(`storage.objects where bucket_id = 'photos' and name like '${base}%'`)).toBe(0)
    await as(db, OP)
    expect(await count(`public.photos where step_key = 'doc_attestation'`)).toBe(1)
    expect(await count(`storage.objects where bucket_id = 'photos' and name like '${base}%'`)).toBe(2)
    await as(db, CAL); expect(await count('public.photos')).toBe(0)
  })
})

describe('calibreur : son rapport fonctionne toujours', () => {
  it('dépose un rapport sur son dossier envoyé, le relit par fonction, pas un autre type, pas le dossier d\'un autre', async () => {
    const id = randomUUID(); await as(db, CAL)
    await db.query(`insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, created_by) values ($1::uuid, $2::uuid, 'rapport_calibrage', 'Rapport', $3, $4, $5::uuid)`, [id, d, `${d}/${id}.pdf`, HEX, CAL])
    expect(await fails(doc(CAL, d, 'autre'))).toMatch(/row-level security/)
    expect(await fails(doc(CAL, dOther, 'rapport_calibrage'))).toMatch(/row-level security/)
    expect((await one<{ r: unknown[] }>(`select public.calibreur_rapports($1) r`, [d])).r).toHaveLength(1)
    expect(await count('public.dossier_documents')).toBe(0)   // jamais de lecture directe
  })
})

describe('retour arrière', () => {
  it('down → les règles précédentes reviennent, rien n\'est perdu ; up → elles se réappliquent', async () => {
    const run = async (f: string) => { await asSuper(db); await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')) }
    await asSuper(db); const before = await count('public.dossier_documents')
    await run('down/25_documents_staff.down.sql'); await run('down/25_documents_staff.down.sql')   // rejouable
    await asSuper(db); expect(await count('public.dossier_documents')).toBeGreaterThanOrEqual(before - 1)   // seule la facture reçue reste ; rien n'est supprimé
    await as(db, T1); expect(await count('public.dossier_documents where kind = \'cession\'')).toBeGreaterThan(0)   // ancien comportement : le technicien relit
    await run('25_documents_staff.sql'); await run('25_documents_staff.sql')
    await as(db, T1); expect(await count('public.dossier_documents')).toBe(0)
  })
})
