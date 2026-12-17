import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 77 : relances J+1, J+2, J+4, J+7 (même lien) et historique pour le bureau.
const ADMIN = '00000000-0000-0000-0000-0000000077a1', TECH = '00000000-0000-0000-0000-0000000077b1'
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql',
  '63_relances_lien.sql', '69_relance_unique.sql', '70_une_photo_obligatoire.sql', '75_lien_unique.sql', '76_declaration_toujours_possible.sql', '77_relances_j1_j2_j4_j7.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite
const service = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const P = (h: number) => new Date(Date.UTC(2026, 10, 23, 10) + h * 3600_000).toISOString()   // lundi 23/11 11:00 Paris + h

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('77_relances_j1_j2_j4_j7.sql'))   // rejouable
  for (const [id, mail, role] of [[ADMIN, 'a@x.fr', 'admin'], [TECH, 't@x.fr', 'technicien']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail]); await db.query(`update public.profiles set role = $2 where id = $1`, [id, role])
  }
})

async function dossierEnvoye() {
  await asSuper(db)
  const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque, client_email, client_prenom) values ('AB-177-CD', 'c@x.fr', 'Léa') returning id`)).rows[0]!.id
  const t = (await db.query<{ id: string }>(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, token_chiffre)
    values ($1, md5(random()::text) || md5(random()::text), now() + interval '90 days', 'portail', 'CHIFFRE') returning id`, [d])).rows[0]!.id
  await db.query(`update public.client_tokens set sent_at = $2, sent_channel = 'email+sms' where id = $1`, [t, P(0)])
  return { d, t }
}
const dues = async (d: string, h: number) => { await service(); return (await db.query<{ etape: number }>(`select etape from public.lien_relances_dues($1::timestamptz) where dossier_id = $2`, [P(h), d])).rows.map((x) => x.etape) }

describe('77 : relances J+1, J+2, J+4, J+7', () => {
  it('calendrier : rien avant J+1, puis une étape à la fois', async () => {
    const { d, t } = await dossierEnvoye()
    expect(await dues(d, 23)).toEqual([])
    expect(await dues(d, 25)).toEqual([1])
    await service(); await db.query(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t]); await db.query(`select public.lien_relance_resultat($1, true, 'email')`, [t])
    expect(await dues(d, 30)).toEqual([])
    expect(await dues(d, 49)).toEqual([2])
    expect(await dues(d, 97)).toEqual([3])     // J+4
    expect(await dues(d, 169)).toEqual([4])    // J+7
    expect(await dues(d, 24 * 9)).toEqual([])  // plus rien après la semaine
  })
  it('étape dépassée sans avoir été faite : marquée « sautée », jamais envoyée en retard', async () => {
    const { d, t } = await dossierEnvoye()
    expect(await dues(d, 100)).toEqual([3])
    await service(); await db.query(`select * from public.lien_relance_reserver($1, $2, 3)`, [d, t])
    await asSuper(db)
    expect((await db.query(`select etape, canaux from public.lien_relances where dossier_id = $1 order by etape`, [d])).rows).toEqual([{ etape: 1, canaux: 'saute' }, { etape: 2, canaux: 'saute' }, { etape: 3, canaux: null }])
  })
  it('historique : envois et relances pour le bureau, refusé au technicien', async () => {
    const { d, t } = await dossierEnvoye()
    await service(); await db.query(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t]); await db.query(`select public.lien_relance_resultat($1, true, 'email')`, [t])
    await as(db, ADMIN)
    const h = (await db.query<{ quoi: string; canal: string | null; etape: number | null }>(`select quoi, canal, etape from public.historique_lien($1)`, [d])).rows
    expect(h).toEqual(expect.arrayContaining([{ quoi: 'envoi', canal: 'email+sms', etape: null }, { quoi: 'relance', canal: 'email', etape: 1 }]))
    await as(db, TECH)
    let e = ''; try { await db.query(`select * from public.historique_lien($1)`, [d]) } catch (x) { e = (x as Error).message }
    expect(e).toMatch(/accès refusé/)
  })
})
