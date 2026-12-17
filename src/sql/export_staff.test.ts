import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Lot E : l'opérateur exporte le dossier (lignes d'export + fichiers du bucket « exports »), comme le super administrateur.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const OP = '00000000-0000-0000-0000-0000000000d1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite, dossier: string
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const insertExport = (uid: string, kind = 'assureur') => db.query(
  `insert into public.dossier_exports (dossier_id, path, filename, kind, created_by) values ($1, $2, 'x.zip', $3, $4)`, [dossier, `${dossier}/${kind}.zip`, kind, uid])
const putFile = (name: string) => db.query(`insert into storage.objects (bucket_id, name) values ('exports', $1)`, [name])

beforeAll(async () => {
  db = await freshDb()
  await db.exec(sql('26_export_staff.sql'))
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [OP, 'o@x.fr'], [T1, 't@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
  dossier = (await db.query<{ id: string }>(`insert into public.dossiers (plaque, technicien_id) values ('AA-111-AA', $1) returning id`, [T1])).rows[0].id
})

describe('export : droits (migration 26)', () => {
  it('l’opérateur crée un export « assureur », le relit, et dépose son fichier', async () => {
    await as(db, OP)
    expect(await fails(insertExport(OP))).toBeNull()
    expect(await fails(putFile(`${dossier}/Dossier_X.zip`))).toBeNull()
    expect((await db.query(`select 1 from public.dossier_exports`)).rows).toHaveLength(1)
    expect((await db.query(`select 1 from storage.objects where bucket_id = 'exports'`)).rows).toHaveLength(1)
  })
  it('l’opérateur ne crée pas d’export « calibreur » et ne supprime rien', async () => {
    await as(db, OP)
    expect(await fails(insertExport(OP, 'calibreur'))).not.toBeNull()
    await db.query(`delete from public.dossier_exports`)
    await asSuper(db)
    expect((await db.query(`select 1 from public.dossier_exports`)).rows).toHaveLength(1)
  })
  it('le technicien ne lit, ne crée ni ne dépose aucun export', async () => {
    await as(db, T1)
    expect((await db.query(`select 1 from public.dossier_exports`)).rows).toHaveLength(0)
    expect((await db.query(`select 1 from storage.objects where bucket_id = 'exports'`)).rows).toHaveLength(0)
    expect(await fails(insertExport(T1))).not.toBeNull()
    expect(await fails(putFile(`${dossier}/Autre.zip`))).not.toBeNull()
  })
  it('le super administrateur garde tous ses droits, dont le dossier calibreur', async () => {
    await as(db, ADMIN)
    expect(await fails(insertExport(ADMIN, 'calibreur'))).toBeNull()
  })
  it('un nom de fichier hors dossier ou avec « .. » est refusé même pour un opérateur', async () => {
    await as(db, OP)
    expect(await fails(putFile('pas-un-dossier/x.zip'))).not.toBeNull()
    expect(await fails(putFile(`${dossier}/../x.zip`))).not.toBeNull()
  })
  it('retour arrière : l’opérateur retombe sans accès, puis la migration se rejoue', async () => {
    await asSuper(db)
    await db.exec(sql('down/26_export_staff.down.sql'))
    await as(db, OP)
    expect((await db.query(`select 1 from public.dossier_exports`)).rows).toHaveLength(0)
    expect(await fails(insertExport(OP))).not.toBeNull()
    await asSuper(db)
    await db.exec(sql('26_export_staff.sql'))
    await as(db, OP)
    expect((await db.query(`select 1 from public.dossier_exports`)).rows.length).toBeGreaterThan(0)
  })
})
