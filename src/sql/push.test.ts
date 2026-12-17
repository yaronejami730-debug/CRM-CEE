import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 48 : jetons de notification push (application mobile) et destinataires d'une notification « dossier envoyé ».
const TECH = '00000000-0000-0000-0000-0000000048a1', TECH2 = '00000000-0000-0000-0000-0000000048a2', CAL = '00000000-0000-0000-0000-0000000048a3', ADMIN = '00000000-0000-0000-0000-0000000048a4'
const tok = (n: number) => `ExponentPushToken[abcdefgh${String(n).padStart(4, '0')}]`
let db: PGlite
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const register = (t: string, p = 'ios') => db.query(`select public.register_push_token($1, $2, 'iPhone test')`, [t, p])
const service = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const recipients = async (d: string, kind: string) => (await one<{ r: { tokens: string[]; plaque: string } | null }>(`select public.push_recipients($1, $2) r`, [d, kind])).r
let contactCal: string

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  await db.exec(readFileSync(`${process.cwd()}/supabase/48_push.sql`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/48_push.sql`, 'utf8'))   // rejouable
  for (const [id, mail] of [[TECH, 't1@x.fr'], [TECH2, 't2@x.fr'], [CAL, 'c@x.fr'], [ADMIN, 'a@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'technicien' where id in ($1, $2)`, [TECH, TECH2])
  await db.query(`update public.profiles set role = 'calibreur' where id = $1`, [CAL])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  contactCal = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal', 'Ibreur', 'Calibreur') returning id`)).id
  await db.query(`update public.profiles set contact_id = $1 where id = $2`, [contactCal, CAL])
})

describe('jetons push', () => {
  it('chacun enregistre et ne lit que les siens ; aucune écriture directe', async () => {
    await as(db, TECH); await register(tok(1))
    await as(db, TECH2); await register(tok(2), 'android')
    await as(db, TECH)
    expect((await db.query(`select token from public.push_tokens`)).rows).toEqual([{ token: tok(1) }])
    expect(await fails(db.query(`insert into public.push_tokens (token, user_id, platform) values ($1, $2, 'ios')`, [tok(9), TECH]))).toMatch(/permission/i)
    expect(await fails(db.query(`update public.push_tokens set user_id = $1`, [TECH2]))).toMatch(/permission/i)
    expect(await fails(db.query(`delete from public.push_tokens`))).toMatch(/permission/i)
  })
  it('jeton invalide, plateforme inconnue, anonyme, compte inactif : refusés', async () => {
    await as(db, TECH)
    expect(await fails(register('pas-un-jeton'))).toMatch(/check|violates/i)
    expect(await fails(register(tok(3), 'windows'))).toMatch(/check|violates/i)
    await as(db, null)
    expect(await fails(register(tok(4)))).toBeTruthy()
    await asSuper(db); await db.query(`update public.profiles set active = false where id = $1`, [TECH2]); await as(db, TECH2)
    expect(await fails(register(tok(5)))).toMatch(/refusé/)
    await asSuper(db); await db.query(`update public.profiles set active = true where id = $1`, [TECH2])
  })
  it('un téléphone prêté : le jeton passe au compte connecté', async () => {
    await as(db, TECH2); await register(tok(1))
    await as(db, TECH)
    expect((await db.query(`select token from public.push_tokens`)).rows).toEqual([])
    await as(db, TECH2)
    expect((await db.query<{ token: string }>(`select token from public.push_tokens order by token`)).rows.map((r) => r.token)).toEqual([tok(1), tok(2)])
  })
  it('déconnexion : seul le propriétaire retire son jeton ; 10 jetons au plus par personne', async () => {
    await as(db, TECH); await db.query(`select public.unregister_push_token($1)`, [tok(2)])   // pas le sien : sans effet
    await as(db, TECH2); expect((await db.query(`select 1 from public.push_tokens where token = $1`, [tok(2)])).rows).toHaveLength(1)
    await db.query(`select public.unregister_push_token($1)`, [tok(2)])
    expect((await db.query(`select 1 from public.push_tokens where token = $1`, [tok(2)])).rows).toHaveLength(0)
    for (let i = 10; i < 22; i++) await register(tok(i))
    expect((await db.query(`select 1 from public.push_tokens`)).rows).toHaveLength(10)
  })
})

describe('destinataires d’une notification', () => {
  let d: string
  beforeAll(async () => {
    await asSuper(db)
    await db.query(`delete from public.push_tokens`)
    await as(db, TECH); await register(tok(30))
    await as(db, CAL); await register(tok(31))
    await asSuper(db)
    d = (await one<{ id: string }>(`insert into public.dossiers (plaque, marque, modele, technicien_id, calibreur_id, date_intervention, creneau) values ('AB-123-CD', 'Renault', 'Clio', $1, $2, '2026-11-03', 'Matin') returning id`, [TECH, contactCal])).id
  })
  it('personne d’autre que le service ne peut les lire', async () => {
    for (const uid of [TECH, ADMIN, null]) { await as(db, uid); expect(await fails(db.query(`select public.push_recipients($1, 'tech')`, [d]))).toMatch(/permission/i) }
  })
  it('dossier pas encore envoyé : aucune notification', async () => {
    await service()
    expect(await recipients(d, 'tech')).toBeNull(); expect(await recipients(d, 'calibreur')).toBeNull()
  })
  it('envoyé au technicien : son jeton et rien d’autre ; au calibreur : le compte lié à sa fiche', async () => {
    await asSuper(db); await db.query(`update public.dossiers set sent_to_tech_at = now(), sent_to_calibreur_at = now() where id = $1`, [d]); await service()
    expect(await recipients(d, 'tech')).toMatchObject({ plaque: 'AB-123-CD', tokens: [tok(30)] })
    expect(await recipients(d, 'calibreur')).toMatchObject({ plaque: 'AB-123-CD', tokens: [tok(31)] })
    expect(await fails(db.query(`select public.push_recipients($1, 'client')`, [d]))).toMatch(/invalide/)
  })
  it('compte désactivé ou dossier sans technicien : personne', async () => {
    await asSuper(db); await db.query(`update public.profiles set active = false where id = $1`, [TECH]); await service()
    expect((await recipients(d, 'tech'))?.tokens).toEqual([])
    await asSuper(db); await db.query(`update public.profiles set active = true where id = $1`, [TECH]); await db.query(`update public.dossiers set technicien_id = null where id = $1`, [d]); await service()
    expect(await recipients(d, 'tech')).toBeNull()
  })
})
