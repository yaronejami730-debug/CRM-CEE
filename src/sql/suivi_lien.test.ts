import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 74 : suivi du lien client (actions du portail), lisible par le bureau seulement, écrit par le serveur seulement.
const ADMIN = '00000000-0000-0000-0000-0000000074a1', TECH = '00000000-0000-0000-0000-0000000074b1'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql',
  '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '74_suivi_lien.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite, d = ''
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('74_suivi_lien.sql'))   // rejouable
  for (const [id, mail, role] of [[ADMIN, 'a@x.fr', 'admin'], [TECH, 't@x.fr', 'technicien']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail]); await db.query(`update public.profiles set role = $2 where id = $1`, [id, role])
  }
  d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque, technicien_id) values ('AA-174-AA', $1) returning id`, [TECH])).rows[0]!.id
})

describe('74 : suivi du lien', () => {
  it('le serveur note les actions ; portal_state renvoie le n° de dossier', async () => {
    await asSuper(db)
    await db.query(`select public.portal_log_event($1, null, 'passe', 'carte_grise')`, [d])
    await db.query(`select public.portal_log_event($1, null, 'ouverture', null)`, [d])
    expect(await fails(db.query(`select public.portal_log_event($1, null, 'inconnu', null)`, [d]))).toMatch(/check/i)
    const st = (await db.query<{ s: { numero: string } }>(`select public.portal_state($1) s`, [d])).rows[0]!.s
    expect(st.numero).toMatch(/^D-/)
  })
  it('le bureau lit ; le technicien ne voit rien ; personne n’écrit directement', async () => {
    await as(db, ADMIN)
    expect((await db.query(`select kind from public.portal_events where dossier_id = $1 order by id`, [d])).rows).toEqual([{ kind: 'passe' }, { kind: 'ouverture' }])
    expect(await fails(db.query(`insert into public.portal_events (dossier_id, kind) values ($1, 'photo')`, [d]))).toMatch(/permission/i)
    expect(await fails(db.query(`select public.portal_log_event($1, null, 'photo', 'x')`, [d]))).toMatch(/permission/i)
    await as(db, TECH)
    expect((await db.query(`select 1 from public.portal_events`)).rows).toHaveLength(0)
  })
})
