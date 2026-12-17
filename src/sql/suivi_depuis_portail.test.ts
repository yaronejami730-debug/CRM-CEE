import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { asSuper, freshDb } from './harness'

// Étape 42 : la page de suivi s'ouvre aussi avec le lien du portail (bouton « Suivre mon sinistre » permanent), sans créer de jeton ni invalider celui de l'e-mail.
const T1 = '00000000-0000-0000-0000-00000000f2b1'
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql']
const hash = (c: string) => c.repeat(64)
let db: PGlite
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const portal = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) =>
  (await one<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r
type Suivi = { numero: string; prenom: string | null; expires_at: string; etapes: { key: string; etat: string }[] } | null

async function dossier(vitrage = 'pare_brise') {
  await asSuper(db)
  const id = (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, client_nom, client_prenom, client_email, client_telephone, client_adresse, n_contrat, equipements, vitrage)
    values ('AB-123-CD', $1, 'Nouveau', now(), 'AXA', 'Durand', 'Léa', 'lea@x.fr', '0612345678', '1 rue X', 'C1', '{"camera_adas":"oui"}', $2) returning id`, [T1, vitrage])).id
  return id
}

const portalToken = async (d: string, h: string) => { await asSuper(db); await db.query(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values ($1, $2, now() + interval '7 days', 'portail')`, [d, h]); await portal() }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  for (const f of LATER) await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/42_suivi_depuis_portail.sql`, 'utf8'))   // rejouable
  await db.query(`insert into auth.users (id, email) values ($1, 't42@x.fr')`, [T1])
})

describe('42 : suivi depuis le lien du portail', () => {
  it('le lien du portail ouvre le suivi ; le lien de suivi (e-mail) marche toujours et n\'est pas invalidé', async () => {
    const d = await dossier()
    await portal()
    const hp = hash('a'), hs = hash('b')
    await portalToken(d, hp)
    await rpc('issue_suivi_token', d, hs, 400)
    const viaPortail = await rpc<Suivi>('portal_suivi_portail', hp)
    const viaSuivi = await rpc<Suivi>('portal_suivi', hs)
    expect(viaPortail?.numero).toBeTruthy(); expect(viaPortail?.prenom).toBe('Léa')
    expect(viaPortail?.etapes.map((e) => e.key)).toEqual(['declaration', 'intervention', 'calibrage', 'cloture'])
    expect(viaPortail?.etapes).toEqual(viaSuivi?.etapes)
    expect(await rpc<Suivi>('portal_suivi', hs)).not.toBeNull()   // pas de nouveau jeton, pas de révocation
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from public.client_tokens where dossier_id = $1 and kind = 'suivi' and revoked_at is null`, [d])).n).toBe(1)
  })
  it('refuse : jeton inconnu, révoqué, expiré, mal formé, et le jeton de suivi ne passe pas par la voie du portail (et inversement)', async () => {
    const d = await dossier()
    await portal()
    const hp = hash('c'), hs = hash('d')
    await portalToken(d, hp); await rpc('issue_suivi_token', d, hs, 400)
    expect(await rpc<Suivi>('portal_suivi_portail', hash('9'))).toBeNull()
    expect(await rpc<Suivi>('portal_suivi_portail', 'abc')).toBeNull()
    expect(await rpc<Suivi>('portal_suivi_portail', hs)).toBeNull()
    expect(await rpc<Suivi>('portal_suivi', hp)).toBeNull()
    await asSuper(db); await db.query(`update public.client_tokens set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour' where token_hash = $1`, [hp])
    await portal(); expect(await rpc<Suivi>('portal_suivi_portail', hp)).toBeNull()
    await asSuper(db); await db.query(`update public.client_tokens set expires_at = now() + interval '1 day', revoked_at = now() where token_hash = $1`, [hp])
    await portal(); expect(await rpc<Suivi>('portal_suivi_portail', hp)).toBeNull()
  })
  it('calibrage « non requis » hors pare-brise (règle de l\'étape 41 conservée) et dossier purgé : rien', async () => {
    const d1 = await dossier(), d2 = await dossier('lunette_arriere')
    await portal()
    await portalToken(d1, hash('e')); await portalToken(d2, hash('f'))
    const cal = async (h: string) => (await rpc<Suivi>('portal_suivi_portail', h))!.etapes.find((e) => e.key === 'calibrage')!.etat
    expect(await cal(hash('e'))).toBe('a_venir'); expect(await cal(hash('f'))).toBe('non_requis')
    await asSuper(db); await db.query(`update public.dossiers set purged_at = now() where id = $1`, [d1])
    await portal(); expect(await rpc<Suivi>('portal_suivi_portail', hash('e'))).toBeNull()
  })
  it('droits : service_role seulement', async () => {
    await asSuper(db)
    for (const fn of ['portal_suivi_portail(text)', 'portal_suivi_dossier(uuid, timestamptz)']) {
      const r = await one<{ a: boolean; b: boolean }>(`select has_function_privilege('anon', 'public.${fn}', 'execute') a, has_function_privilege('authenticated', 'public.${fn}', 'execute') b`)
      expect(r).toEqual({ a: false, b: false })
    }
  })
})
