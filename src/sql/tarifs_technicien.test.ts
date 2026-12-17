import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// 153 (10/12/2026) : grille tarifaire par technicien (marge automatique). RIDE GLASS prérempli, administrateur seulement.
const ADMIN = '00000000-0000-0000-0000-0000000153a1'
const OPE = '00000000-0000-0000-0000-0000000153a2'
const RIDE = '6957d770-2383-4fc7-a435-2d8a189b1450'
const sql = readFileSync(`${process.cwd()}/supabase/153_tarifs_technicien.sql`, 'utf8')
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.query(`insert into public.contacts (id, nom, prenom, entreprise, type) values ($1, 'DODOU SERI', 'Ulrich', 'RIDE GLASS', 'Technicien')`, [RIDE])
  await db.exec(sql)
  await db.exec(sql) // rejouable
  for (const [id, mail, role] of [[ADMIN, 'a153@x.fr', 'admin'], [OPE, 'o153@x.fr', 'operateur']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, active = true where id = $1`, [id, role])
  }
})

describe('153 tarifs_technicien', () => {
  it('RIDE GLASS prérempli : 100 / 110 / 90, lunette vide, colle 30, sans TVA', async () => {
    await asSuper(db)
    const r = (await db.query<Record<string, unknown>>(`select pare_brise::float8 pb, pare_brise_avis5::float8 pb5, vitre_laterale::float8 vl, lunette_arriere, colle_plafond::float8 colle, sans_tva from public.tarifs_technicien where contact_id = $1`, [RIDE])).rows[0]
    expect(r).toMatchObject({ pb: 100, pb5: 110, vl: 90, lunette_arriere: null, colle: 30, sans_tva: true })
  })
  it('opérateur : ne voit pas les tarifs', async () => {
    await as(db, OPE)
    expect((await db.query(`select * from public.tarifs_technicien`)).rows.length).toBe(0)
    expect(await fails(db.query(`insert into public.tarifs_technicien (contact_id, pare_brise) values ($1, 1)`, [RIDE]))).not.toBe(null)
  })
  it('administrateur : lit et modifie (lunette arrière complétée)', async () => {
    await as(db, ADMIN)
    await db.query(`update public.tarifs_technicien set lunette_arriere = 95 where contact_id = $1`, [RIDE])
    expect((await db.query<{ l: number }>(`select lunette_arriere::float8 l from public.tarifs_technicien where contact_id = $1`, [RIDE])).rows[0]?.l).toBe(95)
  })
  it('montant négatif refusé', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.tarifs_technicien set pare_brise = -5 where contact_id = $1`, [RIDE]))).not.toBe(null)
  })
})
