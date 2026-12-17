import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { asSuper, freshDb } from './harness'

// Étape 75 : un seul lien par dossier. La relance J+1 réutilise le lien du client (gardé chiffré), n'en crée pas et ne le révoque jamais.
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql',
  '63_relances_lien.sql', '69_relance_unique.sql', '70_une_photo_obligatoire.sql', '75_lien_unique.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite
const one = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows[0]
const service = async () => { await db.exec('reset role'); await db.exec('set role service_role') }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('75_lien_unique.sql'))   // rejouable
})

async function dossierAvecLien(chiffre: string | null) {
  await asSuper(db)
  const d = (await one<{ id: string }>(`insert into public.dossiers (plaque, client_nom, client_prenom, client_email, client_telephone) values ('AB-175-CD', 'Durand', 'Léa', 'lea@x.fr', '0612345678') returning id`))!.id
  const t = (await one<{ id: string }>(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, sent_at, sent_channel, token_chiffre)
    values ($1, md5(random()::text) || md5(random()::text), now() + interval '90 days', 'portail', now() - interval '25 hours', 'email+sms', $2) returning id`, [d, chiffre]))!.id
  return { d, t }
}

describe('75 : un seul lien par dossier', () => {
  it('la relance réserve le MÊME lien, sans en créer ni en révoquer', async () => {
    const { d, t } = await dossierAvecLien('CHIFFRE')
    await service()
    const r = await one<{ token_id: string; token_chiffre: string }>(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t])
    expect(r).toMatchObject({ token_id: t, token_chiffre: 'CHIFFRE' })
    await asSuper(db)
    expect((await db.query(`select id from public.client_tokens where dossier_id = $1 and revoked_at is null`, [d])).rows).toEqual([{ id: t }])
    // déjà réservée : pas de deuxième relance
    await service()
    expect(await one(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t])).toBeUndefined()
  })
  it('un échec d’envoi ne désactive jamais le lien du client', async () => {
    const { d, t } = await dossierAvecLien('CHIFFRE')
    await service()
    await db.query(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t])
    await db.query(`select public.lien_relance_resultat($1, false, null)`, [t])
    await asSuper(db)
    expect(await one(`select revoked_at from public.client_tokens where id = $1`, [t])).toEqual({ revoked_at: null })
    expect(await one(`select canaux from public.lien_relances where token_id = $1`, [t])).toEqual({ canaux: 'echec' })
  })
  it('succès : relance notée, date d’envoi du lien inchangée', async () => {
    const { d, t } = await dossierAvecLien('CHIFFRE')
    await asSuper(db); const avant = (await one<{ s: string }>(`select sent_at::text s from public.client_tokens where id = $1`, [t]))!.s
    await service()
    await db.query(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t])
    await db.query(`select public.lien_relance_resultat($1, true, 'email')`, [t])
    await asSuper(db)
    expect(await one(`select canaux from public.lien_relances where token_id = $1`, [t])).toEqual({ canaux: 'email' })
    expect((await one<{ s: string }>(`select sent_at::text s from public.client_tokens where id = $1`, [t]))!.s).toBe(avant)
  })
  it('lien d’avant le 22/11 (pas gardé chiffré) : rien ici, la fonction serveur garde l’ancien fonctionnement', async () => {
    const { d, t } = await dossierAvecLien(null)
    await service()
    expect(await one(`select * from public.lien_relance_reserver($1, $2, 1)`, [d, t])).toBeUndefined()
  })
  it('réservée à la clé de service', async () => {
    await db.exec('reset role'); await db.exec('set role authenticated')
    let e = ''; try { await db.query(`select * from public.lien_relance_reserver(gen_random_uuid(), gen_random_uuid(), 1)`) } catch (x) { e = (x as Error).message }
    expect(e).toMatch(/permission/i)
  })
})
