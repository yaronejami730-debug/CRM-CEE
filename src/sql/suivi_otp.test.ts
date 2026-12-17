import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 44 : code de vérification (SMS ou e-mail) avant d'afficher le suivi.
const T1 = '00000000-0000-0000-0000-00000000f4b1'
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql', '44_suivi_otp.sql']
const hash = (c: string) => c.repeat(64)
let db: PGlite
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const service = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) =>
  (await one<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
type Check = { ok: boolean; restants?: number; verrouille?: boolean }

async function dossier(tel: string | null = '0612345678', email: string | null = 'lea@x.fr') {
  await asSuper(db)
  return (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, client_nom, client_prenom, client_email, client_telephone, client_adresse, n_contrat, equipements)
    values ('AB-123-CD', $1, 'Nouveau', now(), 'AXA', 'Durand', 'Léa', $2, $3, '1 rue X', 'C1', '{}') returning id`, [T1, email, tel])).id
}
async function token(d: string, h: string, kind = 'suivi') {
  await asSuper(db)
  if (kind === 'portail') await db.query(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values ($1, $2, now() + interval '30 days', 'portail')`, [d, h])
  else { await service(); await rpc('issue_suivi_token', d, h, 400) }
  await service()
}
/** Fait « vieillir » les codes déjà émis, pour passer la limite d'une minute */
const age = async (seconds: number) => { await asSuper(db); await db.query(`update public.suivi_otp set created_at = created_at - make_interval(secs => $1)`, [seconds]); await service() }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  for (const f of LATER) await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/44_suivi_otp.sql`, 'utf8'))   // rejouable
  await db.query(`insert into auth.users (id, email) values ($1, 't44@x.fr')`, [T1])
})

describe('44 : code de vérification du suivi', () => {
  it('coordonnées du client pour l’envoi : lien de suivi ou de portail ; rien pour un lien inconnu, révoqué ou expiré', async () => {
    const d = await dossier()
    await token(d, hash('a')); await token(d, hash('b'), 'portail')
    expect(await rpc<Record<string, string>>('suivi_otp_target', hash('a'))).toMatchObject({ dossier_id: d, prenom: 'Léa', telephone: '0612345678', email: 'lea@x.fr' })
    expect((await rpc<Record<string, string>>('suivi_otp_target', hash('b')))?.dossier_id).toBe(d)
    expect(await rpc('suivi_otp_target', hash('9'))).toBeNull(); expect(await rpc('suivi_otp_target', 'abc')).toBeNull()
    await asSuper(db); await db.query(`update public.client_tokens set revoked_at = now() where token_hash = $1`, [hash('a')]); await service()
    expect(await rpc('suivi_otp_target', hash('a'))).toBeNull()
    await asSuper(db); await db.query(`update public.client_tokens set created_at = now() - interval '3 days', expires_at = now() - interval '1 day' where token_hash = $1`, [hash('b')]); await service()
    expect(await rpc('suivi_otp_target', hash('b'))).toBeNull()
  })
  it('dossier sans téléphone ni e-mail : valeurs nulles (le serveur n’offre alors aucun moyen)', async () => {
    const d = await dossier(null, null); await token(d, hash('c'))
    expect(await rpc<Record<string, unknown>>('suivi_otp_target', hash('c'))).toMatchObject({ telephone: null, email: null })
  })
  it('bon code : accepté une seule fois ; mauvais code : essais comptés, 5 essais puis verrouillé même avec le bon code', async () => {
    const d = await dossier(); const h = hash('d'); await token(d, h)
    await rpc('suivi_otp_issue', h, 'sms', hash('1'))
    expect(await rpc<Check>('suivi_otp_check', h, hash('2'))).toEqual({ ok: false, restants: 4, verrouille: false })
    expect(await rpc<Check>('suivi_otp_check', h, hash('1'))).toEqual({ ok: true })
    expect(await rpc<Check>('suivi_otp_check', h, hash('1'))).toMatchObject({ ok: false, verrouille: true })   // déjà utilisé
    await age(61)
    await rpc('suivi_otp_issue', h, 'email', hash('3'))
    for (const n of [4, 3, 2, 1]) expect(await rpc<Check>('suivi_otp_check', h, hash('9'))).toMatchObject({ ok: false, restants: n })
    expect(await rpc<Check>('suivi_otp_check', h, hash('9'))).toEqual({ ok: false, restants: 0, verrouille: true })
    expect(await rpc<Check>('suivi_otp_check', h, hash('3'))).toMatchObject({ ok: false, verrouille: true })   // le bon code ne passe plus
  })
  it('un nouveau code annule le précédent ; un code expiré ne passe pas ; stocke l’empreinte, jamais le code', async () => {
    const d = await dossier(); const h = hash('e'); await token(d, h)
    await rpc('suivi_otp_issue', h, 'sms', hash('1')); await age(61)
    await rpc('suivi_otp_issue', h, 'sms', hash('2'))
    expect(await rpc<Check>('suivi_otp_check', h, hash('1'))).toMatchObject({ ok: false, restants: 4 })
    expect(await rpc<Check>('suivi_otp_check', h, hash('2'))).toEqual({ ok: true })
    await age(61); await rpc('suivi_otp_issue', h, 'sms', hash('4'))
    await asSuper(db); await db.query(`update public.suivi_otp set expires_at = now() - interval '1 second' where consumed_at is null`); await service()
    expect(await rpc<Check>('suivi_otp_check', h, hash('4'))).toMatchObject({ ok: false, verrouille: true })
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from public.suivi_otp where code_hash !~ '^[0-9a-f]{64}$'`)).n).toBe(0)
  })
  it('limites d’envoi : 1 par minute, 5 par heure et par lien ; moyen inconnu, empreinte ou lien invalides refusés', async () => {
    const d = await dossier(); const h = hash('f'); await token(d, h)
    await rpc('suivi_otp_issue', h, 'email', hash('1'))
    expect(await fails(rpc('suivi_otp_issue', h, 'email', hash('2')))).toMatch(/Patientez une minute/)
    for (const c of ['2', '3', '4', '5']) { await age(61); await rpc('suivi_otp_issue', h, 'sms', hash(c)) }
    await age(61)
    expect(await fails(rpc('suivi_otp_issue', h, 'sms', hash('6')))).toMatch(/Trop de demandes/)
    expect(await fails(rpc('suivi_otp_issue', h, 'fax', hash('6')))).toMatch(/Moyen d’envoi|Moyen d'envoi/)
    expect(await fails(rpc('suivi_otp_issue', h, 'sms', 'xyz'))).toMatch(/Code invalide/)
    expect(await fails(rpc('suivi_otp_issue', hash('8'), 'sms', hash('6')))).toMatch(/n'est plus valable|n’est plus valable/)
  })
  it('session : ouverte après un code juste, liée au lien, expire, refusée si le lien est révoqué', async () => {
    const d = await dossier(); const h = hash('5'), h2 = hash('6'); await token(d, h); await token(await dossier(), h2)
    expect(await rpc('suivi_session_ok', h, hash('7'))).toBe(false)
    await rpc('suivi_session_issue', h, hash('7'), 12)
    expect(await rpc('suivi_session_ok', h, hash('7'))).toBe(true)
    expect(await rpc('suivi_session_ok', h2, hash('7'))).toBe(false)         // pas valable sur un autre lien
    expect(await rpc('suivi_session_ok', h, hash('6'))).toBe(false); expect(await rpc('suivi_session_ok', h, 'abc')).toBe(false)
    expect(await fails(rpc('suivi_session_issue', h, 'abc', 12))).toMatch(/Session invalide/)
    await asSuper(db); await db.query(`update public.suivi_session set expires_at = now() - interval '1 second'`); await service()
    expect(await rpc('suivi_session_ok', h, hash('7'))).toBe(false)
    await rpc('suivi_session_issue', h, hash('5'), 12)
    await asSuper(db); await db.query(`update public.client_tokens set revoked_at = now() where token_hash = $1`, [h]); await service()
    expect(await rpc('suivi_session_ok', h, hash('5'))).toBe(false)
  })
  it('rien n’est accessible depuis le navigateur (anonyme ou connecté) : tables et fonctions fermées', async () => {
    const d = await dossier(); await token(d, hash('7'))
    for (const who of [null, T1]) {
      await as(db, who)
      expect(await fails(db.query('select * from public.suivi_otp'))).toMatch(/permission/)
      expect(await fails(db.query('select * from public.suivi_session'))).toMatch(/permission/)
      expect(await fails(db.query('select public.suivi_otp_target($1)', [hash('7')]))).toMatch(/permission/)
      expect(await fails(db.query('select public.suivi_otp_issue($1, $2, $3)', [hash('7'), 'sms', hash('1')]))).toMatch(/permission/)
      expect(await fails(db.query('select public.suivi_otp_check($1, $2)', [hash('7'), hash('1')]))).toMatch(/permission/)
      expect(await fails(db.query('select public.suivi_session_ok($1, $2)', [hash('7'), hash('1')]))).toMatch(/permission/)
    }
  })
})
