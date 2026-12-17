import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 40 : assureur du lead, relance « préparation de votre dossier » (réservation atomique, idempotence, exclusions, essais)
// et conversion manuelle (assureur repris). La relance ne crée ni dossier ni lien et ne touche pas au statut du lead.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql']
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const rows = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows
const one = async <T>(q: string, params: unknown[] = []) => (await rows<T>(q, params))[0]
const past = () => new Date(Date.now() - 3600_000).toISOString()
const lead = async (o: { nom?: string; tel: string; email?: string | null; kind?: string; assureur?: string | null; due?: string | null; statut?: string }) =>
  (await one<{ id: string }>(`insert into public.leads (kind, contact_nom, telephone, email, assureur, prep_mail_due_at, statut, source)
     values ($1, $2, $3, $4, $5, $6, $7, 'landing-page') returning id`,
    [o.kind ?? 'client', o.nom ?? 'Jean Test', o.tel, o.email === undefined ? 'jean@x.fr' : o.email, o.assureur ?? 'MAIF', o.due === undefined ? past() : o.due, o.statut ?? 'Nouveau'])).id
const pending = async () => (await rows<{ id: string }>('select public.lead_followup_pending(5) as id')).map((r) => r.id)
type Claim = { id: string; email: string; prenom: string | null; assureur: string | null }
const claim = async (limit = 50, max = 5) => rows<Claim>('select * from public.lead_followup_claim($1, $2)', [limit, max])
const leadRow = (id: string) => one<{ dossier_id: string | null; statut: string; prep_mail_attempts: number; prep_mail_sent_at: string | null; prep_mail_error: string | null }>(
  'select dossier_id, statut, prep_mail_attempts, prep_mail_sent_at, prep_mail_error from public.leads where id = $1', [id])
const backoff = (id: string) => db.query(`update public.leads set prep_mail_last_try_at = now() - interval '11 minutes' where id = $1`, [id])
const count = async (q: string, params: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int n from ${q}`, params)).n

beforeAll(async () => {
  db = await freshDb()
  for (const f of LATER) { try { await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(readFileSync(`${process.cwd()}/supabase/40_relance_lead.sql`, 'utf8'))   // rejouable
  await asSuper(db)
  await db.query(`insert into auth.users (id, email) values ($1, 'admin@x.fr')`, [ADMIN])
  await db.query(`update public.profiles set role = 'admin', active = true where id = $1`, [ADMIN])
})

describe('colonnes et contraintes', () => {
  it('assureur limité à 60 caractères ; compteur d’essais à 0 ; ni origine de dossier ni pré-déclaration', async () => {
    await asSuper(db)
    expect(await fails(lead({ tel: '0600000001', assureur: 'x'.repeat(61) }))).toMatch(/leads_assureur_chk/)
    const id = await lead({ tel: '0600000001', assureur: 'Je ne sais pas', due: null })
    expect(await one('select assureur, prep_mail_attempts, prep_mail_sent_at from public.leads where id = $1', [id])).toEqual({ assureur: 'Je ne sais pas', prep_mail_attempts: 0, prep_mail_sent_at: null })
    expect(await count(`information_schema.columns where table_schema = 'public' and table_name = 'dossiers' and column_name = 'origine'`)).toBe(0)
    expect(await count(`information_schema.columns where table_schema = 'public' and table_name = 'leads' and column_name = 'prep_mail_dossier_id'`)).toBe(0)
    expect(await count(`pg_proc where proname in ('lead_to_dossier_core', 'lead_followup_token')`)).toBe(0)
  })
})

describe('relance : qui est éligible', () => {
  it('seul un lead client, échu, avec e-mail, non converti, encore ouvert et sans opposition est en attente', async () => {
    await asSuper(db)
    await db.exec('delete from public.leads')
    const a = await lead({ tel: '0611000001' })
    await lead({ tel: '0611000002', email: null })                               // pas d'e-mail
    await lead({ tel: '0611000003', email: '' })                                 // e-mail vide
    await lead({ tel: '0611000004', due: null })                                 // rien de planifié
    await lead({ tel: '0611000005', due: new Date(Date.now() + 3600_000).toISOString() })   // pas encore échu
    await lead({ tel: '0611000006', kind: 'partenaire' })
    for (const st of ['RDV pris', 'Gagné', 'Perdu', 'Injoignable']) await lead({ tel: `06110001${st.length}${st.charCodeAt(0) % 10}`, statut: st })
    const dnc = await lead({ tel: '0611000007' }); await db.query('update public.leads set do_not_contact = true where id = $1', [dnc])
    const conv = await lead({ tel: '0611000008' })
    await as(db, ADMIN); await db.query('select public.lead_to_dossier($1)', [conv]); await asSuper(db)   // converti à la main : pas d'e-mail 2
    const open = await lead({ tel: '0611000009', statut: 'À rappeler' })
    expect((await pending()).sort()).toEqual([a, open].sort())
  })
})

describe('relance : réservation atomique, essais, résultat', () => {
  it('claim réserve une fois (id, e-mail, prénom, assureur) sans créer de dossier ni changer le statut ; pas de seconde réservation avant 10 min', async () => {
    await asSuper(db)
    await db.exec('delete from public.leads')
    const a = await lead({ tel: '0622000001', nom: 'Jean Test', assureur: 'MAIF' })
    const c1 = await claim()
    expect(c1).toEqual([{ id: a, email: 'jean@x.fr', prenom: 'Jean', assureur: 'MAIF' }])
    expect(await leadRow(a)).toEqual({ dossier_id: null, statut: 'Nouveau', prep_mail_attempts: 1, prep_mail_sent_at: null, prep_mail_error: null })
    expect(await count(`public.dossiers where client_telephone = '0622000001'`)).toBe(0)
    expect(await count('public.client_tokens')).toBe(0)
    expect(await claim()).toEqual([])                                            // réservé il y a moins de 10 min
    expect(await pending()).toEqual([])
  })
  it('échec d’envoi : erreur conservée, nouvel essai après 10 min ; succès : sent_at définitif, plus jamais réservé, un échec tardif n’efface rien', async () => {
    await asSuper(db)
    const a = (await one<{ id: string }>(`select id from public.leads where telephone = '0622000001'`)).id
    await db.query('select public.lead_followup_result($1, false, $2)', [a, 'brevo 500'])
    expect(await leadRow(a)).toMatchObject({ prep_mail_error: 'brevo 500', prep_mail_sent_at: null })
    await backoff(a)
    expect(await pending()).toEqual([a])
    expect((await claim()).map((r) => r.id)).toEqual([a])
    expect(await leadRow(a)).toMatchObject({ prep_mail_attempts: 2, prep_mail_error: null, dossier_id: null, statut: 'Nouveau' })
    await db.query('select public.lead_followup_result($1, true, null)', [a])
    expect((await leadRow(a)).prep_mail_sent_at).not.toBeNull()
    expect(await leadRow(a)).toMatchObject({ prep_mail_attempts: 2, prep_mail_error: null, dossier_id: null, statut: 'Nouveau' })
    await backoff(a)
    expect(await pending()).toEqual([]); expect(await claim()).toEqual([])      // déjà envoyé : plus jamais
    await db.query('select public.lead_followup_result($1, false, $2)', [a, 'tard'])
    expect((await leadRow(a)).prep_mail_error).toBeNull()                        // un échec tardif n'efface pas le succès
  })
  it('entre deux essais : lead converti à la main ou passé « RDV pris » → plus d’e-mail', async () => {
    await asSuper(db)
    await db.exec('delete from public.leads')
    const a = await lead({ tel: '0633000001' }), b = await lead({ tel: '0633000002' })
    expect((await claim()).map((r) => r.id).sort()).toEqual([a, b].sort())
    await db.query('select public.lead_followup_result($1, false, $2)', [a, 'brevo 500'])
    await db.query('select public.lead_followup_result($1, false, $2)', [b, 'brevo 500'])
    await as(db, ADMIN); await db.query('select public.lead_to_dossier($1)', [a]); await asSuper(db)
    await db.query(`update public.leads set statut = 'RDV pris' where id = $1`, [b])
    await backoff(a); await backoff(b)
    expect(await pending()).toEqual([]); expect(await claim()).toEqual([])
  })
  it('plafond d’essais, limite de lot, erreur tronquée à 300 caractères', async () => {
    await asSuper(db)
    await db.exec('delete from public.leads')
    const ids = []
    for (let i = 0; i < 4; i++) ids.push(await lead({ tel: `06330000${i}1` }))
    await db.query('update public.leads set prep_mail_attempts = 5 where id = $1', [ids[0]])
    expect(await pending()).toHaveLength(3)
    expect(await claim(2)).toHaveLength(2)
    expect(await claim(50)).toHaveLength(1)
    await db.query('select public.lead_followup_result($1, false, $2)', [ids[1], 'x'.repeat(1000)])
    expect((await one<{ n: number }>('select length(prep_mail_error) as n from public.leads where id = $1', [ids[1]])).n).toBe(300)
    expect(await claim(0, 1)).toEqual([])                                        // limite min 1, mais tout est réservé ou plafonné
  })
  it('conversion manuelle : règles de l’étape 29, assureur repris sauf « Autre » / « Je ne sais pas », idempotente ; un lead converti ne reçoit pas l’e-mail 2', async () => {
    await asSuper(db)
    await db.exec('delete from public.leads')
    const a = await lead({ tel: '0644000001', nom: 'Jean Test', assureur: 'AXA' }), b = await lead({ tel: '0644000002', assureur: 'Je ne sais pas' }), c = await lead({ tel: '0644000003', assureur: 'Autre' })
    const p = await lead({ tel: '0644000004', kind: 'partenaire' })
    await as(db, ADMIN)
    const da = (await one<{ d: string }>('select public.lead_to_dossier($1) as d', [a])).d
    const dbb = (await one<{ d: string }>('select public.lead_to_dossier($1) as d', [b])).d
    const dc = (await one<{ d: string }>('select public.lead_to_dossier($1) as d', [c])).d
    expect((await one<{ d: string }>('select public.lead_to_dossier($1) as d', [a])).d).toBe(da)   // idempotent
    expect(await fails(db.query('select public.lead_to_dossier($1)', [p]))).toMatch(/lead client/)
    await asSuper(db)
    expect(await one('select assureur, client_prenom, client_nom, client_email, client_telephone, statut from public.dossiers where id = $1', [da]))
      .toEqual({ assureur: 'AXA', client_prenom: 'Jean', client_nom: 'Test', client_email: 'jean@x.fr', client_telephone: '0644000001', statut: 'Nouveau' })
    expect(await leadRow(a)).toMatchObject({ dossier_id: da, statut: 'Intéressé' })
    expect((await one<{ a: string | null }>('select assureur as a from public.dossiers where id = $1', [dbb])).a).toBeNull()
    expect((await one<{ a: string | null }>('select assureur as a from public.dossiers where id = $1', [dc])).a).toBeNull()
    expect(await count(`public.audit_log where dossier_id = $1 and action = 'creation'`, [da])).toBe(1)
    expect(await pending()).toEqual([]); expect(await claim()).toEqual([])
    await as(db, null)
    expect(await fails(db.query('select public.lead_to_dossier($1)', [a]))).toMatch(/permission|refusé/)
  })
})

describe('droits et planification', () => {
  it('les fonctions de relance sont refusées aux rôles anon / authenticated (clé de service seulement)', async () => {
    for (const who of [null, ADMIN]) {
      await as(db, who)
      expect(await fails(db.query('select public.lead_followup_pending(5)'))).toMatch(/permission|refusé/)
      expect(await fails(db.query('select * from public.lead_followup_claim(1, 5)'))).toMatch(/permission|refusé/)
      expect(await fails(db.query('select public.lead_followup_result($1, true, null)', [ADMIN]))).toMatch(/permission|refusé/)
      expect(await fails(db.query(`select public.schedule_lead_followup('https://x.supabase.co/functions/v1/lead-followup', 'secret-de-test-assez-long')`))).toMatch(/permission|refusé/)
    }
    await asSuper(db)
  })
  it('schedule_lead_followup : URL et secret contrôlés ; sans pg_cron, échec explicite ; unschedule ne casse rien', async () => {
    await asSuper(db)
    expect(await fails(db.query(`select public.schedule_lead_followup('http://evil/x', 'secret-de-test-assez-long')`))).toMatch(/URL/)
    expect(await fails(db.query(`select public.schedule_lead_followup('https://x.supabase.co/functions/v1/lead-followup', 'court')`))).toMatch(/Secret/)
    expect(await fails(db.query(`select public.schedule_lead_followup('https://x.supabase.co/functions/v1/lead-followup', 'secret-de-test-assez-long')`))).toMatch(/pg_cron/)
    expect(await fails(db.query('select public.unschedule_lead_followup()'))).toBeNull()
  })
})
