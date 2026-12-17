import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// 155 (10/12/2026) : parler au technicien OU au calibreur, messages programmés (envoi par la tâche de chaque minute, annulation avant l'envoi).
const ADMIN = '00000000-0000-0000-0000-0000000155a1', T1 = '00000000-0000-0000-0000-0000000155b1', CAL = '00000000-0000-0000-0000-0000000155c1'
const dir = `${process.cwd()}/supabase`
const sql = (f: string) => readFileSync(`${dir}/${f}`, 'utf8')
// toutes les migrations numérotées après le socle du harnais, dans l'ordre (jusqu'à 155 compris)
const LATER = readdirSync(dir).filter((f) => /^\d{2,3}_.*\.sql$/.test(f) && Number(f.split('_')[0]) >= 31 && Number(f.split('_')[0]) <= 155)
  .sort((a, b) => Number(a.split('_')[0]) - Number(b.split('_')[0]) || a.localeCompare(b))
let db: PGlite, dossier = ''
const rows = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const echecs: string[] = []

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { echecs.push(`${f}: ${(e as Error).message}`) } }
  for (const [id, mail, role] of [[ADMIN, 'a155@x.fr', 'admin'], [T1, 't155@x.fr', 'technicien'], [CAL, 'c155@x.fr', 'calibreur']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, role_key = $2, nom = $3 where id = $1`, [id, role, `Nom ${role}`])
  }
  const cal = (await rows<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal', 'Ibreur', 'Calibreur') returning id`))[0]!.id
  await db.query(`update public.profiles set contact_id = $1 where id = $2`, [cal, CAL])
  dossier = (await rows<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, calibreur_id, sent_to_calibreur_at, calibrage_requis) values ('AA-155-AA', $1, now(), $2, now(), true) returning id`, [T1, cal]))[0]!.id
}, 240_000)

describe('155 : messages programmés, technicien OU calibreur', () => {
  it('la migration passe et se rejoue', async () => {
    expect(echecs.filter((e) => e.startsWith('155_'))).toEqual([])
    await asSuper(db); await db.exec(sql('155_messages_programmes.sql'))
  })
  it('le bureau programme ; un message trop proche part tout de suite ; trop loin refusé', async () => {
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_messages (dossier_id, body, pour, envoyer_at) values ($1, 'Rappel : RDV demain 9 h', 'technicien', now() + interval '1 day')`, [dossier])
    await db.query(`insert into public.dossier_messages (dossier_id, body, pour, envoyer_at) values ($1, 'Presque maintenant', 'calibreur', now() + interval '10 seconds')`, [dossier])
    await db.query(`insert into public.dossier_messages (dossier_id, body, pour) values ($1, 'Pour le calibreur', 'calibreur')`, [dossier])
    expect(await fails(db.query(`insert into public.dossier_messages (dossier_id, body, envoyer_at) values ($1, 'x', now() + interval '200 days')`, [dossier]))).toMatch(/90 jours/)
    const r = await rows<{ body: string; prog: boolean }>(`select body, envoyer_at is not null as prog from public.dossier_messages where dossier_id = $1 order by id`, [dossier])
    expect(r).toEqual([{ body: 'Rappel : RDV demain 9 h', prog: true }, { body: 'Presque maintenant', prog: false }, { body: 'Pour le calibreur', prog: false }])
  })
  it('un technicien connecté ne programme pas, et ne voit ni le calibreur ni le programmé', async () => {
    await as(db, T1)
    await db.query(`insert into public.dossier_messages (dossier_id, body, pour, envoyer_at) values ($1, 'Tech', 'calibreur', now() + interval '1 day')`, [dossier])
    const vus = await rows<{ body: string }>(`select body from public.dossier_messages where dossier_id = $1 order by id`, [dossier])
    expect(vus.map((x) => x.body)).toEqual(['Tech'])   // le programmé du bureau pas encore parti, ceux du calibreur jamais
    await as(db, CAL)
    expect((await rows<{ body: string }>(`select body from public.dossier_messages where dossier_id = $1 order by id`, [dossier])).map((x) => x.body)).toEqual(['Presque maintenant', 'Pour le calibreur'])
    await asSuper(db)
    expect((await rows<{ e: boolean }>(`select envoyer_at is null as e from public.dossier_messages where body = 'Tech'`))[0]!.e).toBe(true)
  })
  it('envoi à l’heure : une seule fois, date = heure d’envoi ; alors visible du technicien', async () => {
    await asSuper(db)
    await db.query(`update public.dossier_messages set envoyer_at = now() - interval '1 minute' where body = 'Rappel : RDV demain 9 h'`)
    await db.exec('set role service_role')
    const a = await rows<{ pour: string }>(`select pour from public.messages_programmes_envoyer(50)`)
    expect(a).toEqual([{ pour: 'technicien' }])
    expect(await rows(`select * from public.messages_programmes_envoyer(50)`)).toEqual([])
    await as(db, T1)
    expect((await rows<{ body: string }>(`select body from public.dossier_messages where dossier_id = $1 order by id`, [dossier])).map((x) => x.body)).toContain('Rappel : RDV demain 9 h')
    await as(db, CAL)
    expect((await rows<{ body: string }>(`select body from public.dossier_messages where dossier_id = $1`, [dossier])).map((x) => x.body)).not.toContain('Rappel : RDV demain 9 h')
  })
  it('annulation : bureau seulement, avant l’envoi ; jamais envoyé ensuite', async () => {
    await as(db, ADMIN)
    const id = (await rows<{ id: number }>(`insert into public.dossier_messages (dossier_id, body, pour, envoyer_at) values ($1, 'À annuler', 'tous', now() + interval '2 hours') returning id`, [dossier]))[0]!.id
    await as(db, T1)
    expect(await fails(db.query(`select public.annuler_message_programme($1)`, [id]))).toMatch(/bureau/i)
    await as(db, ADMIN)
    expect((await rows<{ r: boolean }>(`select public.annuler_message_programme($1) r`, [id]))[0]!.r).toBe(true)
    expect((await rows<{ r: boolean }>(`select public.annuler_message_programme($1) r`, [id]))[0]!.r).toBe(false)
    await asSuper(db)
    await db.query(`update public.dossier_messages set envoyer_at = now() - interval '1 minute' where id = $1`, [id])
    await db.exec('set role service_role')
    expect(await rows(`select * from public.messages_programmes_envoyer(50)`)).toEqual([])
  })
  it('fonctions serveur fermées aux navigateurs', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select * from public.messages_programmes_envoyer(5)`))).toMatch(/permission/i)
    expect(await fails(db.query(`select public.calibreur_message($1, 'x', 'y')`, [dossier]))).toMatch(/permission/i)
    expect(await fails(db.query(`select public.saisie_annuler_message($1, 1)`, [dossier]))).toMatch(/permission/i)
  })
  it('le calibreur de l’app écrit : rôle calibreur_app imposé, jamais programmé', async () => {
    await asSuper(db); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); await db.exec('set role service_role')
    await db.exec('grant select, insert on public.dossier_messages to service_role').catch(() => undefined)
    await db.query(`select public.calibreur_message($1, '  Calibrage fait  ', 'Ibreur Cal')`, [dossier])
    await asSuper(db)
    expect(await rows(`select author_role, author_nom, body, pour from public.dossier_messages where body = 'Calibrage fait'`)).toEqual([{ author_role: 'calibreur_app', author_nom: 'Ibreur Cal', body: 'Calibrage fait', pour: null }])
  })
})
