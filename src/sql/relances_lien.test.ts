import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 63 : relances automatiques du lien sécurisé (+2 h, +6 h, +12 h, +24 h, +48 h après l'envoi du conseiller, 08:00–21:00 Paris),
// tant que le portail n'est pas complet (5 pièces, date du sinistre, déclaration enregistrée) ; chaque relance dit ce qui manque.
const STAFF = '00000000-0000-0000-0000-0000000063a1'
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql']
const P = '2026-11-02T10:00:00Z'   // 11:00 à Paris
let db: PGlite
let n = 0
const hash = () => (++n).toString(16).padStart(64, '0')
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const service = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
type Due = { dossier_id: string; etape: number; ancre_token_id: string; manquants: string[] }

async function dossier(o: { email?: string | null; statut?: string } = {}) {
  await asSuper(db)
  return (await one<{ id: string }>(`insert into public.dossiers (plaque, statut, client_nom, client_prenom, client_email, client_telephone)
    values ('AB-123-CD', $1, 'Durand', 'Léa', $2, '0612345678') returning id`, [o.statut ?? 'Nouveau', o.email === undefined ? 'lea@x.fr' : o.email])).id
}
/** Lien envoyé par le conseiller il y a `h` heures (par rapport à P) */
async function envoi(d: string, h: number) {
  await asSuper(db)
  await db.query(`update public.client_tokens set revoked_at = now() where dossier_id = $1 and kind = 'portail' and revoked_at is null`, [d])
  return (await one<{ id: string }>(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, sent_at, sent_channel)
    values ($1, $2, now() + interval '60 days', 'portail', $3::timestamptz - make_interval(hours => $4), 'email') returning id`, [d, hash(), P, h])).id
}
/** Photo envoyée par le client depuis son portail */
async function photo(d: string, slot: string) { await service(); await db.query(`select public.portal_register_photo($1, gen_random_uuid(), $2, $3, 'UA', null)`, [d, slot, 'a'.repeat(64)]) }
/** Pièce déposée par le client */
async function piece(d: string, kind: 'carte_grise_client' | 'attestation_client') {
  await asSuper(db)
  await db.query(`insert into public.dossier_documents (dossier_id, kind, label, path) values ($1::uuid, $2, $2, $3)`, [d, kind, `${d}/${kind}.pdf`])
}
const dues = async (at = P) => { await service(); return (await db.query<Due>(`select * from public.lien_relances_dues($1::timestamptz)`, [at])).rows }
const dueOf = async (d: string, at = P) => (await dues(at)).filter((x) => x.dossier_id === d)
const emettre = async (x: Due) => { await service(); return (await one<{ r: string | null }>(`select public.lien_relance_emettre($1, $2, $3, $4, 7) r`, [x.dossier_id, x.ancre_token_id, x.etape, hash()])).r }
const resultat = async (t: string, ok: boolean, canaux: string | null = 'email+sms') => { await service(); await db.query(`select public.lien_relance_resultat($1, $2, $3)`, [t, ok, canaux]) }
const actifs = async (d: string) => { await asSuper(db); return (await db.query<{ id: string }>(`select id from public.client_tokens where dossier_id = $1 and kind = 'portail' and revoked_at is null`, [d])).rows.map((r) => r.id) }
const lignes = async (d: string) => { await asSuper(db); return (await db.query<{ etape: number; canaux: string | null; tentatives: number }>(`select etape, canaux, tentatives from public.lien_relances where dossier_id = $1 order by etape`, [d])).rows }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  for (const f of LATER) await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
  const sql = readFileSync(`${process.cwd()}/supabase/63_relances_lien.sql`, 'utf8')
  await db.exec(sql); await db.exec(sql)   // rejouable
  await db.query(`insert into auth.users (id, email) values ($1, 's63@x.fr')`, [STAFF])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [STAFF])
})

describe('relances du lien sécurisé', () => {
  it('étape 1 à +2 h, nouveau lien (ancien révoqué), idempotente, puis étape 2 à +6 h ; une relance ne devient jamais une ancre', async () => {
    const d = await dossier()
    const ancre = await envoi(d, 1)
    expect(await dueOf(d)).toEqual([])
    await asSuper(db); await db.query(`update public.client_tokens set sent_at = $2::timestamptz - interval '2 hours' where id = $1`, [ancre, P])
    const [x] = await dueOf(d)
    expect(x).toMatchObject({ etape: 1, ancre_token_id: ancre, manquants: ['carte_grise', 'attestation', 'photo_gros_plan', 'photo_plan_large', 'photo_interieur', 'date_sinistre', 'declaration'] })
    const t = await emettre(x!)
    expect(t).toBeTruthy()
    expect(await emettre(x!)).toBeNull()                       // deuxième passage concurrent : rien
    expect(await actifs(d)).toEqual([t])
    await resultat(t!, true)
    await asSuper(db)
    expect(await one(`select sent_channel from public.client_tokens where id = $1`, [t])).toEqual({ sent_channel: 'email+sms' })
    expect((await one<{ n: number }>(`select count(*)::int n from public.audit_log where dossier_id = $1 and action = 'lien_envoye' and details->>'canal' = 'email+sms'`, [d]))!.n).toBe(1)
    expect(await dueOf(d)).toEqual([])
    const plus4 = new Date(Date.parse(P) + 4 * 3600_000).toISOString()   // 6 h après l'envoi du conseiller
    expect(await dueOf(d, plus4)).toMatchObject([{ etape: 2, ancre_token_id: ancre }])
  })

  it('relances manquées (nuit, panne) : on saute à la dernière étape échue, les précédentes sont marquées', async () => {
    const d = await dossier()
    await envoi(d, 50)
    const [x] = await dueOf(d)
    expect(x!.etape).toBe(5)
    const t = await emettre(x!); await resultat(t!, true, 'email')
    const s = (n: number) => ({ etape: n, canaux: 'saute', tentatives: 1 })
    expect(await lignes(d)).toEqual([s(1), s(2), s(3), s(4), { etape: 5, canaux: 'email', tentatives: 1 }])
    expect(await dueOf(d)).toEqual([])
    const d3 = await dossier(); await envoi(d3, 13)
    expect(await dueOf(d3)).toMatchObject([{ etape: 3 }])   // +12 h
    const d4 = await dossier(); await envoi(d4, 30)
    expect(await dueOf(d4)).toMatchObject([{ etape: 4 }])   // +24 h
  })

  it('fenêtre 08:00–21:00 Paris', async () => {
    const d = await dossier()
    await envoi(d, 3)
    expect(await dueOf(d, '2026-11-02T20:30:00Z')).toEqual([])   // 21:30 Paris
    expect(await dueOf(d, '2026-11-02T06:30:00Z')).toEqual([])   // 07:30 Paris (envoi alors « dans le futur » de toute façon)
    expect(await dueOf(d, '2026-11-02T19:50:00Z')).toHaveLength(1)   // 20:50 Paris
  })

  it('échec d\'envoi : le lien précédent du client est rétabli, retentée, 3 tentatives au plus', async () => {
    const d = await dossier()
    const ancre = await envoi(d, 2)
    for (let i = 1; i <= 3; i++) {
      const [x] = await dueOf(d)
      expect(x).toMatchObject({ etape: 1 })
      const t = await emettre(x!)
      expect(t).toBeTruthy()
      await resultat(t!, false, null)
      expect(await actifs(d)).toEqual([ancre])                 // le client garde un lien qui marche
    }
    expect(await lignes(d)).toEqual([{ etape: 1, canaux: 'echec', tentatives: 3 }])
    expect(await dueOf(d)).toEqual([])                          // abandonnée après 3 échecs
    const plus4 = new Date(Date.parse(P) + 4 * 3600_000).toISOString()
    expect(await dueOf(d, plus4)).toMatchObject([{ etape: 2 }])  // l'étape suivante reste prévue
  })

  it('un nouvel envoi du conseiller relance la série', async () => {
    const d = await dossier()
    await envoi(d, 7)
    const [x] = await dueOf(d)
    expect(x!.etape).toBe(2)
    const t = await emettre(x!); await resultat(t!, true)
    const nouvel = await envoi(d, 1)
    expect(await dueOf(d)).toEqual([])
    await asSuper(db); await db.query(`update public.client_tokens set sent_at = $2::timestamptz - interval '2 hours' where id = $1`, [nouvel, P])
    expect(await dueOf(d)).toMatchObject([{ etape: 1, ancre_token_id: nouvel }])
  })

  it('liste exacte de ce qui manque au portail (5 pièces, « à refaire », date, déclaration) ; plus rien quand tout est là', async () => {
    const d = await dossier(); await envoi(d, 3)
    const tout = ['carte_grise', 'attestation', 'photo_gros_plan', 'photo_plan_large', 'photo_interieur', 'date_sinistre', 'declaration']
    expect(await dueOf(d)).toMatchObject([{ etape: 1, manquants: tout }])
    await piece(d, 'carte_grise_client')                         // avis d’impôt déposée en document
    await photo(d, 'cl_memo_assurance'); await photo(d, 'cl_bris_2'); await photo(d, 'cl_bris_1')
    expect((await dueOf(d))[0]!.manquants).toEqual(['photo_interieur', 'date_sinistre', 'declaration'])
    await asSuper(db)
    await db.query(`insert into public.client_photo_reviews (dossier_id, slot, decision, message, created_at) values ($1, 'cl_bris_2', 'a_refaire', 'Trop floue', now() + interval '1 minute')`, [d])
    await photo(d, 'cl_bris_3')
    await asSuper(db); await db.query(`update public.dossiers set date_sinistre = '2026-10-20' where id = $1`, [d])
    expect((await dueOf(d))[0]!.manquants).toEqual(['photo_gros_plan:refaire', 'declaration'])
    await asSuper(db); await db.query(`delete from public.client_photo_reviews where dossier_id = $1`, [d])
    const [x] = await dueOf(d)
    expect(x!.manquants).toEqual(['declaration'])               // les 5 pièces et la date sont là : on relance encore pour la déclaration
    await asSuper(db); await db.query(`update public.dossiers set client_declared_at = now() where id = $1`, [d])
    expect(await dueOf(d)).toEqual([])
    expect(await emettre(x!)).toBeNull()                        // complété entre la lecture et l'émission : rien
  })

  it('rien si dossier clôturé, statut avancé, sans e-mail, ou envoi trop ancien', async () => {
    const clos = await dossier({ statut: 'Clos' }); await envoi(clos, 3)
    const sansMail = await dossier({ email: ' ' }); await envoi(sansMail, 3)
    const vieux = await dossier(); await envoi(vieux, 24 * 30)
    await asSuper(db)
    const avance = (await one<{ key: string }>(`select key from public.statuts where ordre >= 55 order by ordre limit 1`))!.key
    const av = await dossier({ statut: avance }); await envoi(av, 3)
    const ids = (await dues()).map((x) => x.dossier_id)
    for (const d of [clos, sansMail, vieux, av]) expect(ids).not.toContain(d)
    // émission refusée aussi si le dossier est clôturé entre-temps
    const d = await dossier(); const a = await envoi(d, 3)
    await asSuper(db); await db.query(`update public.dossiers set statut = 'Clos' where id = $1`, [d])
    expect(await emettre({ dossier_id: d, etape: 1, ancre_token_id: a, manquants: [] })).toBeNull()
  })

  it('droits : clé de service seulement ; le personnel lit le journal', async () => {
    await as(db, STAFF)
    expect(await fails(db.query(`select * from public.lien_relances_dues()`))).toMatch(/permission/i)
    expect(await fails(db.query(`select public.lien_relance_resultat(gen_random_uuid(), true, 'email')`))).toMatch(/permission/i)
    expect(await fails(db.query(`insert into public.lien_relances (dossier_id, ancre_token_id, etape) select id, gen_random_uuid(), 1 from public.dossiers limit 1`))).toMatch(/permission|row-level/i)
    expect((await one<{ n: number }>(`select count(*)::int n from public.lien_relances`))!.n).toBeGreaterThan(0)
    await as(db, null)
    expect(await fails(db.query(`select * from public.lien_relances_dues()`))).toMatch(/permission/i)
    await asSuper(db)
  })
})
