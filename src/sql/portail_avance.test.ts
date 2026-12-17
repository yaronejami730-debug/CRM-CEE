import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Migration 28 : le portail passe le dossier à « Infos client reçues » quand tout est reçu.
const T1 = '00000000-0000-0000-0000-0000000000b3'
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const portal = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const adv = async (d: string) => (await one<{ r: string }>('select public.portal_auto_advance($1) as r', [d])).r

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  await db.exec(readFileSync(`${process.cwd()}/supabase/22_portail.sql`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/28_portail_avance.sql`, 'utf8'))
  await db.query(`insert into auth.users (id, email) values ($1, 't3@x.fr')`, [T1])
})

describe('portail : avance automatique', () => {
  it('reste « Nouveau » tant que le formulaire ou les photos manquent, puis avance une seule fois', async () => {
    await asSuper(db)
    const d = (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, client_nom, client_prenom, client_email, client_telephone, client_adresse, assureur, n_contrat)
      values ('AB-123-CD', $1, 'Dupont', 'Jean', 'j@x.fr', '0600000000', '1 rue X', 'AXA', 'C1') returning id`, [T1])).id
    await portal()
    expect(await adv(d)).toBe('Nouveau')
    for (const s of ['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2']) await one('select public.portal_register_photo($1,$2,$3,$4,$5)', [d, randomUUID(), s, 'c'.repeat(64), 'UA'])
    expect(await adv(d)).toBe('Nouveau')
    await one('select public.portal_register_photo($1,$2,$3,$4,$5)', [d, randomUUID(), 'cl_bris_3', 'c'.repeat(64), 'UA'])
    expect(await adv(d)).toBe('Infos client reçues')
    expect(await adv(d)).toBe('Infos client reçues')
  })
  it('n\'est exécutable que par la clé de service', async () => {
    await as(db, T1)
    expect(await fails(adv(randomUUID()))).toMatch(/permission denied/)
    await as(db, null)
    expect(await fails(adv(randomUUID()))).toMatch(/permission denied/)
  })
})
