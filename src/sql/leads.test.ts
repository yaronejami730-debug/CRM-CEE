import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const TP1 = '00000000-0000-0000-0000-0000000000d1'
const TP2 = '00000000-0000-0000-0000-0000000000d2'
const TECH = '00000000-0000-0000-0000-0000000000b1'
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const count = async (q: string) => (await one<{ n: number }>(`select count(*)::int n from ${q}`)).n
let seq = 0
async function lead(o: Record<string, unknown> = {}) {
  await asSuper(db)
  const tel = (o.tel as string) ?? `06 10 20 ${String(30 + seq).padStart(2, '0')} ${String(10 + seq++).padStart(2, '0')}`
  return (await one<{ id: string }>(
    `insert into public.leads (kind, societe, contact_nom, telephone, statut, assigned_to, next_callback_at, consent_at, consent_proof, do_not_contact, campagne)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) returning id`,
    [o.kind ?? 'partenaire', o.societe ?? 'Garage Test', o.contact ?? 'M. Test', tel, o.statut ?? 'Nouveau', o.assigned ?? null, o.callback ?? null,
     o.consent ?? null, o.proof ?? null, o.dnc ?? false, o.campagne ?? null])).id
}
// suppression contrôlée (le journal des appels est protégé : seule la purge peut l'effacer)
const wipe = async () => { await asSuper(db); await db.exec(`select set_config('app.lead_purge', '1', false)`); await db.exec(`delete from public.leads`); await db.exec(`select set_config('app.lead_purge', '', false)`) }
const claim = async (who: string, kind: string | null = null) => { await as(db, who); return (await one<{ r: { id: string; assigned_to: string } | null }>(`select public.claim_next_lead($1) r`, [kind])).r }
const call = async (who: string, id: string, outcome: string, note: string | null = null, cb: string | null = null) => { await as(db, who); return (await one<{ r: Record<string, unknown> }>(`select public.log_call($1::uuid, $2, $3, $4::timestamptz, 30) r`, [id, outcome, note, cb])).r }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, m] of [[ADMIN, 'admin@x.fr'], [TP1, 'tp1@x.fr'], [TP2, 'tp2@x.fr'], [TECH, 'tech@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, m])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'telepro' where id in ($1, $2)`, [TP1, TP2])
  await db.query(`insert into public.app_settings (key, value) values ('call_window_b2b', '"off"')`) // partenaires : fenêtre horaire désactivée pour que les tests ne dépendent pas de l'heure
})

describe('télépro : périmètre', () => {
  let mine: string, other: string, pool: string
  it('prépare', async () => { mine = await lead({ assigned: TP1 }); other = await lead({ assigned: TP2 }); pool = await lead({}) })
  it('il ne voit que SES leads (ni ceux d\'un autre télépro, ni le vivier non affecté)', async () => {
    await as(db, TP1)
    const ids = (await db.query<{ id: string }>(`select id from public.leads`)).rows.map((r) => r.id)
    expect(ids).toEqual([mine])
  })
  it('il ne voit aucun dossier, journal, contact, réglage sensible ; seulement son profil', async () => {
    await as(db, TP1)
    for (const t of ['public.dossiers', 'public.dossiers_tech', 'public.audit_log', 'public.contacts', 'public.photos', 'public.dossier_documents', 'public.dossier_exports', 'public.lead_optouts']) expect(await count(t), t).toBe(0)
    expect(await count('public.profiles')).toBe(1); expect(await count('public.checklist_templates')).toBe(0)
  })
  it('il n\'écrit rien directement : ni leads, ni appels, ni oppositions', async () => {
    await as(db, TP1)
    expect(await fails(db.query(`insert into public.leads (telephone) values ('0611223344')`))).toMatch(/row-level security/)
    expect((await db.query(`update public.leads set statut = 'Gagné', assigned_to = $1 where id = $2 returning id`, [TP1, mine])).rows).toHaveLength(0)
    expect((await db.query(`update public.leads set assigned_to = $1 where id = $2 returning id`, [TP1, other])).rows).toHaveLength(0)
    expect((await db.query(`delete from public.leads returning id`)).rows).toHaveLength(0)
    expect(await fails(db.query(`insert into public.lead_calls (lead_id, outcome) values ($1, 'Intéressé')`, [mine]))).toMatch(/permission denied|row-level security/)
    expect(await fails(db.query(`insert into public.lead_optouts (phone_hash) values ('x')`))).toMatch(/permission denied|row-level security/)
  })
  it('un technicien, un calibreur ou un utilisateur non connecté n\'ont aucun accès aux leads', async () => {
    await as(db, TECH); expect(await count('public.leads')).toBe(0)
    expect(await fails(db.query(`select public.claim_next_lead(null)`))).toMatch(/accès refusé/)
    await as(db, null); expect(await fails(db.query(`select count(*) from public.leads`))).toMatch(/permission denied/)
    expect(await fails(db.query(`select public.claim_next_lead(null)`))).toMatch(/permission denied/)
  })
  it('l\'admin voit et affecte tout', async () => {
    await as(db, ADMIN); expect(await count('public.leads')).toBeGreaterThanOrEqual(3)
    await db.query(`update public.leads set assigned_to = $1 where id = $2`, [TP1, pool])
  })
})

describe('file d\'appel', () => {
  it('le télépro reçoit le prochain lead, qui lui est affecté et verrouillé ; un autre télépro ne le reçoit pas en même temps', async () => {
    await wipe()
    const a = await lead({ societe: 'A' }), b = await lead({ societe: 'B' })
    const r1 = await claim(TP1); expect(r1?.id).toBe(a); expect(r1?.assigned_to).toBe(TP1)
    const r2 = await claim(TP2); expect(r2?.id).toBe(b)
    expect((await claim(TP2))?.id).toBe(b) // son propre verrou : il retrouve le même
  })
  it('jamais : opposition, clos, rappel futur ; en priorité : rappels échus', async () => {
    await wipe()
    await lead({ societe: 'DNC', dnc: true }); await lead({ societe: 'Gagné', statut: 'Gagné' }); await lead({ societe: 'Perdu', statut: 'Perdu' })
    await lead({ societe: 'Futur', callback: new Date(Date.now() + 3600_000).toISOString() })
    const normal = await lead({ societe: 'Normal' }); const due = await lead({ societe: 'Rappel échu', statut: 'À rappeler', callback: new Date(Date.now() - 3600_000).toISOString() })
    expect((await claim(TP1))?.id).toBe(due)
    await call(TP1, due, 'Messagerie')
    expect((await claim(TP1))?.id).toBe(normal)
    await call(TP1, normal, 'Intéressé')
    expect(await claim(TP1)).toBeNull() // plus rien d'appelable
  })
  it('un lead affecté reste à son télépro ; un verrou posé sur un lead du vivier expire et le libère', async () => {
    await wipe()
    const mine = await lead({}); expect((await claim(TP1))?.id).toBe(mine)
    await asSuper(db); await db.query(`update public.leads set locked_until = now() - interval '1 minute' where id = $1`, [mine])
    expect(await claim(TP2)).toBeNull() // affecté à TP1 : TP2 n'y touche pas, même verrou expiré
    await wipe()
    const pool = await lead({}); await asSuper(db); await db.query(`update public.leads set locked_by = $2, locked_until = now() + interval '10 minutes' where id = $1`, [pool, TP1])
    expect(await claim(TP2)).toBeNull() // verrou valide posé par un autre
    await asSuper(db); await db.query(`update public.leads set locked_until = now() - interval '1 minute' where id = $1`, [pool])
    expect((await claim(TP2))?.id).toBe(pool) // verrou expiré : disponible
  })
})

describe('enregistrer un appel : règles et conséquences', () => {
  let id: string
  it('refusé : lead non affecté, résultat inconnu, note trop longue, rappel sans date', async () => {
    await wipe()
    id = await lead({ assigned: TP1 })
    expect(await fails(call(TP2, id, 'Intéressé'))).toMatch(/accès refusé/)
    expect(await fails(call(TP1, id, 'Peut-être'))).toMatch(/invalide/)
    expect(await fails(call(TP1, id, 'Messagerie', 'x'.repeat(1001)))).toMatch(/trop longue/)
    expect(await fails(call(TP1, id, 'Rappel demandé'))).toMatch(/Date de rappel/)
    expect(await fails(call(TP1, id, 'Rappel demandé', null, new Date(Date.now() - 86400_000).toISOString()))).toMatch(/Date de rappel/)
  })
  it('pas de réponse → à rappeler demain ; la note est ajoutée à la fiche ; le journal garde l\'auteur', async () => {
    const r = await call(TP1, id, 'Pas de réponse', 'Sonne dans le vide')
    expect(r.statut).toBe('À rappeler'); expect(r.call_count).toBe(1); expect(String(r.notes)).toContain('Sonne dans le vide')
    expect(new Date(String(r.next_callback_at)).getTime()).toBeGreaterThan(Date.now() + 20 * 3600_000)
    await asSuper(db)
    expect((await one<{ user_id: string; outcome: string }>(`select user_id, outcome from public.lead_calls where lead_id = $1`, [id]))).toEqual({ user_id: TP1, outcome: 'Pas de réponse' })
  })
  it('rappel demandé : date conservée ; intéressé ; rendez-vous pris', async () => {
    const cb = new Date(Date.now() + 2 * 86400_000).toISOString()
    expect((await call(TP1, id, 'Rappel demandé', null, cb)).statut).toBe('À rappeler')
    expect((await call(TP1, id, 'Intéressé')).statut).toBe('Intéressé')
    expect((await call(TP1, id, 'RDV pris')).statut).toBe('RDV pris')
  })
  it('quatre tentatives sans succès : « injoignable »', async () => {
    const x = await lead({ assigned: TP1 })
    for (let i = 0; i < 3; i++) expect((await call(TP1, x, 'Pas de réponse')).statut).toBe('À rappeler')
    expect((await call(TP1, x, 'Messagerie')).statut).toBe('Injoignable')
  })
  it('« pas intéressé » et « faux numéro » closent le lead', async () => {
    const a = await lead({ assigned: TP1 }), b = await lead({ assigned: TP1 })
    expect((await call(TP1, a, 'Pas intéressé')).statut).toBe('Perdu'); expect((await call(TP1, b, 'Faux numéro')).statut).toBe('Perdu')
  })
  it('« ne plus appeler » : opposition enregistrée, plus jamais appelable, appel suivant refusé', async () => {
    const x = await lead({ assigned: TP1 })
    const r = await call(TP1, x, 'Ne plus appeler'); expect(r.do_not_contact).toBe(true)
    expect(await fails(call(TP1, x, 'Intéressé'))).toMatch(/ne doit pas être contactée/)
    await asSuper(db); expect(await count('public.lead_optouts')).toBeGreaterThanOrEqual(1)
  })
  it('un lead verrouillé par un autre télépro ne peut pas être appelé par un tiers', async () => {
    const x = await lead({}); await claim(TP1)
    await asSuper(db); await db.query(`update public.leads set assigned_to = $2 where id = $1`, [x, TP2])
    await asSuper(db); await db.query(`update public.leads set locked_by = $2, locked_until = now() + interval '10 minutes' where id = $1`, [x, TP1])
    expect(await fails(call(TP2, x, 'Intéressé'))).toMatch(/en cours d'appel/)
  })
})

describe('opposition persistante, doublons, conformité', () => {
  it('l\'opposition survit à la suppression et à la ré-importation, quel que soit le format du numéro', async () => {
    await asSuper(db)
    const x = await lead({ tel: '06 12 34 56 78', societe: 'Garage Opposé' })
    await db.query(`update public.leads set do_not_contact = true, dnc_reason = 'Demande' where id = $1`, [x])
    await db.query(`delete from public.leads where id = $1`, [x]) // même supprimé…
    const again = await one<{ do_not_contact: boolean; statut: string }>(`insert into public.leads (telephone, societe) values ('+33 6 12 34 56 78', 'Réimport') returning do_not_contact, statut`)
    expect(again).toEqual({ do_not_contact: true, statut: 'Perdu' }) // …le numéro reste bloqué
  })
  it('doublons : un numéro n\'existe qu\'une fois par type, tous formats confondus ; deux types distincts possibles', async () => {
    await asSuper(db)
    await db.query(`insert into public.leads (telephone, kind) values ('0699887766', 'partenaire')`)
    expect(await fails(db.query(`insert into public.leads (telephone, kind) values ('+33 6 99 88 77 66', 'partenaire')`))).toMatch(/duplicate key|leads_phone_uq/)
    expect(await fails(db.query(`insert into public.leads (telephone, kind) values ('0033699887766', 'partenaire')`))).toMatch(/duplicate key|leads_phone_uq/)
    await db.query(`insert into public.leads (telephone, kind) values ('0699887766', 'client')`)
    expect(await fails(db.query(`insert into public.leads (telephone, external_id) values ('0600000001', 'meta-1'), ('0600000002', 'meta-1')`))).toMatch(/duplicate key|external_id/)
    expect(await fails(db.query(`insert into public.leads (telephone) values ('123')`))).toMatch(/violates check|invalide/)
  })
  it('lever une opposition : réservé à l\'admin, avec motif ; le numéro n\'est plus bloqué', async () => {
    await asSuper(db)
    const x = await lead({ tel: '06 55 44 33 22' }); await db.query(`update public.leads set do_not_contact = true where id = $1`, [x])
    await as(db, TP1); expect((await db.query(`update public.leads set do_not_contact = false where id = $1 returning id`, [x])).rows).toHaveLength(0)
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.leads set do_not_contact = false where id = $1`, [x]))).toMatch(/Motif obligatoire/)
    await db.query(`update public.leads set dnc_reason = 'Demande de la personne' where id = $1`, [x])
    expect(await fails(db.query(`update public.leads set do_not_contact = false where id = $1`, [x]))).toMatch(/Motif obligatoire/)
    await db.query(`update public.leads set do_not_contact = false, dnc_reason = 'La personne a rappelé et consent de nouveau' where id = $1`, [x])
    await asSuper(db); await db.query(`delete from public.leads where id = $1`, [x])
    expect((await one<{ d: boolean }>(`insert into public.leads (telephone) values ('0655443322') returning do_not_contact d`)).d).toBe(false)
  })
  it('particuliers : appelables seulement avec consentement daté de moins d\'un an ET preuve ; plafond de 4 appels sur 30 jours', async () => {
    await asSuper(db)
    const sans = await lead({ kind: 'client' })
    const vieux = await lead({ kind: 'client', consent: new Date(Date.now() - 400 * 86400_000).toISOString(), proof: 'Formulaire Meta' })
    const sansPreuve = await lead({ kind: 'client', consent: new Date().toISOString(), proof: '  ' })
    const ok = await lead({ kind: 'client', consent: new Date().toISOString(), proof: 'Formulaire Meta « Pare-brise » — case cochée' })
    const callable = async (id: string) => (await one<{ c: boolean }>(`select public.lead_callable(l) c from public.leads l where id = $1`, [id])).c
    const inWindow = (await one<{ w: boolean }>(`select public.call_window_ok('client') w`)).w
    expect(await callable(sans)).toBe(false); expect(await callable(vieux)).toBe(false); expect(await callable(sansPreuve)).toBe(false)
    expect(await callable(ok)).toBe(inWindow) // vrai seulement dans la fenêtre horaire légale
    await asSuper(db)
    for (let i = 0; i < 4; i++) await db.query(`insert into public.lead_calls (lead_id, outcome, user_id) values ($1, 'Messagerie', $2)`, [ok, TP1])
    expect(await callable(ok)).toBe(false)
  })
  it('fenêtres d\'appel : particuliers jours ouvrés 10h-13h et 14h-20h (heure de Paris) ; jamais le week-end', async () => {
    await asSuper(db)
    const w = async (iso: string, kind = 'client') => (await one<{ w: boolean }>(`select public.call_window_ok($1, $2::timestamptz) w`, [kind, iso])).w
    expect(await w('2026-10-12T09:30:00+02:00')).toBe(false) // lundi 9h30
    expect(await w('2026-10-12T11:00:00+02:00')).toBe(true)  // lundi 11h
    expect(await w('2026-10-12T13:30:00+02:00')).toBe(false) // pause de midi
    expect(await w('2026-10-12T15:00:00+02:00')).toBe(true)
    expect(await w('2026-10-12T20:30:00+02:00')).toBe(false) // soir
    expect(await w('2026-10-10T11:00:00+02:00')).toBe(false) // samedi
    expect(await w('2026-10-11T15:00:00+02:00')).toBe(false) // dimanche
  })
  it('un lead client sans consentement n\'est jamais distribué', async () => {
    await wipe()
    await lead({ kind: 'client' })
    expect(await claim(TP1, 'client')).toBeNull()
  })
})

describe('journal des appels, conservation', () => {
  let x: string
  it('prépare', async () => { await wipe(); x = await lead({ assigned: TP1 }); await call(TP1, x, 'Messagerie') })
  it('journal non modifiable ni supprimable, par personne (propriétaire compris)', async () => {
    for (const w of [TP1, ADMIN]) {
      await as(db, w)
      expect((await db.query(`update public.lead_calls set outcome = 'RDV pris' returning id`)).rows).toHaveLength(0) // aucune règle de modification
      expect((await db.query(`delete from public.lead_calls returning id`)).rows).toHaveLength(0)
    }
    await asSuper(db)
    expect(await fails(db.query(`update public.lead_calls set outcome = 'RDV pris'`))).toMatch(/lecture seule/)
    expect(await fails(db.query(`delete from public.lead_calls`))).toMatch(/lecture seule/)
  })
  it('le télépro lit ses appels ; un autre télépro non', async () => {
    await as(db, TP1); expect(await count('public.lead_calls')).toBe(1)
    await as(db, TP2); expect(await count('public.lead_calls')).toBe(0)
  })
  it('purge : admin seulement ; supprime les leads anciens et clos avec leur journal ; garde l\'opposition', async () => {
    await asSuper(db)
    const old = await lead({ statut: 'Perdu' }); await db.query(`update public.leads set created_at = now() - interval '30 months', last_call_at = now() - interval '30 months' where id = $1`, [old])
    await db.query(`insert into public.lead_calls (lead_id, outcome, user_id) values ($1, 'Pas intéressé', $2)`, [old, TP1])
    const recent = await lead({ statut: 'Perdu' }); const active = await lead({ statut: 'Intéressé' })
    await as(db, TP1); expect(await fails(db.query(`select public.purge_leads(24)`))).toMatch(/accès refusé/)
    await as(db, ADMIN); expect((await one<{ n: number }>(`select public.purge_leads(24) n`)).n).toBe(1)
    await asSuper(db)
    expect(await count(`public.leads where id = '${old}'`)).toBe(0); expect(await count(`public.lead_calls where lead_id = '${old}'`)).toBe(0)
    expect(await count(`public.leads where id in ('${recent}', '${active}')`)).toBe(2)
    expect(await count('public.lead_optouts')).toBeGreaterThanOrEqual(2) // les oppositions ne sont jamais purgées
  })
})
