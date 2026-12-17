import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 43 : lien calibreur (jeton → code SMS à 4 chiffres → session 5 h), expiration 48 h après l'intervention, aucune lecture directe des tables.
const ADMIN = '00000000-0000-0000-0000-00000000c431', TECH = '00000000-0000-0000-0000-00000000c432'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql',
  '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql', '43_calibreur_lien.sql']
const H = (c: string) => c.repeat(64)
let db: PGlite, contact: string
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const svc = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) => (await one<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r
const fails = async (p: Promise<unknown>) => { try { await p; return '' } catch (e) { return (e as Error).message } }

async function dossier(over: { creneau?: string | null; date?: string | null; calibreur?: boolean } = {}) {
  await asSuper(db)
  const date = over.date === undefined ? '2099-10-26' : over.date   // futur : le lien ne doit pas être déjà expiré le jour où le test tourne
  return (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, client_nom, client_prenom, client_telephone, client_adresse, date_intervention, creneau, calibreur_id, vin, marque)
    values ('AB-123-CD', $1, 'Après pose', now(), 'Exemple', 'Jean', '0600000000', '12 rue X, 75000 Paris', $2, $3, $4, 'VF1AB123456789012', 'Renault') returning id`,
    [TECH, date, over.creneau === undefined ? '18h' : over.creneau, over.calibreur === false ? null : contact])).id
}
const issue = async (d: string, h: string) => { await as(db, ADMIN); return rpc<{ link_id: string; email: string; expires_at: string }>('cal_issue_link', d, h) }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  for (const f of LATER) await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/43_calibreur_lien.sql`, 'utf8'))   // rejouable
  for (const [id, mail] of [[ADMIN, 'a43@x.fr'], [TECH, 't43@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  contact = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type, email, telephone) values ('Cal', 'Ibreur', 'Calibreur', 'cal@speed.fr', '0611223344') returning id`)).id
})

describe('43 : création du lien', () => {
  it('expire 48 h après la date et l\'heure du créneau (heure de Paris)', async () => {
    const d = await dossier({ creneau: '18h', date: '2026-10-26' })
    const r = await issue(d, H('a'))
    expect(r.email).toBe('cal@speed.fr')
    expect(new Date(r.expires_at).toISOString()).toBe('2026-10-28T17:00:00.000Z')   // lundi 26 octobre 18 h (UTC+1 depuis le 25 oct.) + 48 h
  })
  it('créneau « 9h30-11h » : la première heure ; sans heure lisible : fin de journée', async () => {
    const a = await issue(await dossier({ creneau: '9h30-11h', date: '2026-10-26' }), H('b'))
    expect(new Date(a.expires_at).toISOString()).toBe('2026-10-28T08:30:00.000Z')
    const b = await issue(await dossier({ creneau: 'Matin', date: '2026-10-26' }), H('c'))
    expect(new Date(b.expires_at).toISOString()).toBe('2026-10-28T22:59:00.000Z')
  })
  it('refuse sans date, sans calibreur affecté, sans e-mail ou téléphone enregistré, et pour un non-administrateur', async () => {
    expect(await fails(issue(await dossier({ date: null }), H('d')))).toMatch(/date d'intervention/)
    expect(await fails(issue(await dossier({ calibreur: false }), H('e')))).toMatch(/calibreur/)
    await asSuper(db)
    const sans = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type, email) values ('Sans', 'Tel', 'Calibreur', 's@x.fr') returning id`)).id
    const d = await dossier(); await asSuper(db); await db.query(`update public.dossiers set calibreur_id = $1 where id = $2`, [sans, d])
    expect(await fails(issue(d, H('f')))).toMatch(/téléphone/)
    await as(db, TECH)
    expect(await fails(rpc('cal_issue_link', await dossier(), H('9')))).toMatch(/refusé/i)
  })
  it('un nouveau lien annule le précédent', async () => {
    const d = await dossier()
    const l1 = await issue(d, H('1')), l2 = await issue(d, H('2'))
    await svc()
    expect(await rpc('cal_open', H('1'))).toBeNull()
    expect((await rpc<{ link_id: string }>('cal_open', H('2')))?.link_id).toBe(l2.link_id)
    expect(l1.link_id).not.toBe(l2.link_id)
  })
})

describe('43 : code SMS et session', () => {
  it('le bon code ouvre ; il ne sert qu\'une fois ; 5 mauvais essais l\'annulent', async () => {
    const link = (await issue(await dossier(), H('3'))).link_id
    await svc()
    expect(await rpc('cal_new_code', link, H('4'))).toBe(true)
    expect(await rpc('cal_check_code', link, H('5'))).toBe(false)
    expect(await rpc('cal_check_code', link, H('4'))).toBe(true)
    expect(await rpc('cal_check_code', link, H('4'))).toBe(false)
    expect(await rpc('cal_new_code', link, H('6'))).toBe(true)
    for (let i = 0; i < 5; i++) expect(await rpc('cal_check_code', link, H('7'))).toBe(false)
    expect(await rpc('cal_check_code', link, H('6'))).toBe(false)   // annulé après 5 essais
  })
  it('3 SMS par heure au plus', async () => {
    const link = (await issue(await dossier(), H('8'))).link_id
    await svc()
    for (let i = 0; i < 3; i++) expect(await rpc('cal_new_code', link, H(String(i)))).toBe(true)
    expect(await rpc('cal_new_code', link, H('9'))).toBe(false)
  })
  it('un code expiré ne marche pas', async () => {
    const link = (await issue(await dossier(), H('a1'.slice(0, 1) === 'a' ? 'e' : 'f'))).link_id
    await svc(); await rpc('cal_new_code', link, H('1'))
    await asSuper(db); await db.query(`update public.cal_codes set expires_at = now() - interval '1 second' where link_id = $1`, [link]); await svc()
    expect(await rpc('cal_check_code', link, H('1'))).toBe(false)
  })
  it('session : valable 5 h d\'inactivité, prolongée à chaque appel, morte avec le lien', async () => {
    const link = (await issue(await dossier(), H('1'.replace('1', 'd')))).link_id
    await svc(); await rpc('cal_new_session', link, H('5'))
    expect(await rpc('cal_session_ok', link, H('5'))).toBe(true)
    await asSuper(db); await db.query(`update public.cal_sessions set last_seen_at = now() - interval '4 hours 59 minutes' where link_id = $1`, [link]); await svc()
    expect(await rpc('cal_session_ok', link, H('5'))).toBe(true)    // 4 h 59 : encore bonne, et prolongée
    await asSuper(db); await db.query(`update public.cal_sessions set last_seen_at = now() - interval '5 hours 1 minute' where link_id = $1`, [link]); await svc()
    expect(await rpc('cal_session_ok', link, H('5'))).toBe(false)   // 5 h sans activité : nouveau SMS
    await asSuper(db); await db.query(`update public.cal_sessions set last_seen_at = now() where link_id = $1`, [link])
    await db.query(`update public.cal_links set expires_at = now() - interval '1 second' where id = $1`, [link]); await svc()
    expect(await rpc('cal_session_ok', link, H('5'))).toBe(false)   // lien expiré : la session ne sert plus
  })
  it('une session d\'un autre lien ne marche pas', async () => {
    const l1 = (await issue(await dossier(), H('5'))).link_id
    await svc(); await rpc('cal_new_session', l1, H('c'))
    const l2 = (await issue(await dossier(), H('6'))).link_id
    await svc()
    expect(await rpc('cal_session_ok', l2, H('c'))).toBe(false)
  })
})

describe('43 : fiche, rapport, accès direct', () => {
  it('la fiche montre le dossier sans montant ni assurance ; un lien expiré ne s\'ouvre plus', async () => {
    const d = await dossier(); const r = await issue(d, H('f'.repeat(1)))
    await svc()
    const f = await rpc<Record<string, unknown>>('cal_fiche', r.link_id)
    expect(f).toMatchObject({ plaque: 'AB-123-CD', client_nom: 'Jean Exemple', client_adresse: '12 rue X, 75000 Paris', controles: [], photos: [] })
    expect(Object.keys(f).join(' ')).not.toMatch(/montant|assur|franchise|contrat/i)
    await asSuper(db); await db.query(`update public.cal_links set expires_at = now() - interval '1 second' where id = $1`, [r.link_id]); await svc()
    expect(await rpc('cal_open', H('f'))).toBeNull()
  })
  it('le rapport est enregistré une fois par fichier, 5 au plus, refusé après expiration', async () => {
    const r = await issue(await dossier(), H('1'.repeat(1)).replace(/^1/, '0'))
    await svc()
    for (let i = 0; i < 5; i++) await rpc('cal_register_report', r.link_id, crypto.randomUUID(), `p/${i}.pdf`, H('a'), 1000, 'application/pdf')
    expect(await fails(rpc('cal_register_report', r.link_id, crypto.randomUUID(), 'p/6.pdf', H('a'), 1000, 'application/pdf'))).toMatch(/maximum/)
    const r2 = await issue(await dossier(), H('9'.repeat(1)).replace(/^9/, '7'))
    await asSuper(db); await db.query(`update public.cal_links set expires_at = now() - interval '1 second' where id = $1`, [r2.link_id]); await svc()
    expect(await fails(rpc('cal_register_report', r2.link_id, crypto.randomUUID(), 'p/x.pdf', H('a'), 1, 'application/pdf'))).toMatch(/plus valable/)
  })
  it('aucune table ni fonction de lecture n\'est ouverte aux comptes connectés ou anonymes', async () => {
    for (const who of [ADMIN, TECH, null]) {
      await as(db, who)
      for (const t of ['cal_links', 'cal_codes', 'cal_sessions']) expect(await fails(db.query(`select * from public.${t}`))).toMatch(/permission denied/)
      for (const fn of ['cal_open(\'' + H('a') + '\')', 'cal_fiche(gen_random_uuid())', 'cal_contact(gen_random_uuid())', 'cal_check_code(gen_random_uuid(), \'' + H('a') + '\')'])
        expect(await fails(db.query(`select public.${fn}`))).toMatch(/permission denied/)
    }
  })
  it('le journal garde la création du lien et le dépôt du rapport', async () => {
    await asSuper(db)
    const a = (await db.query<{ action: string }>(`select distinct action from public.audit_log where action in ('lien_calibreur_cree', 'rapport_calibrage_depose')`)).rows.map((x) => x.action).sort()
    expect(a).toEqual(['lien_calibreur_cree', 'rapport_calibrage_depose'])
  })
})
