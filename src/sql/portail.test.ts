import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Lot A : portail client (supabase/22_portail.sql). Le portail passe par la clé de service ; le client n'a aucun accès direct à la base.
const OP = '00000000-0000-0000-0000-0000000000d2'
const T1 = '00000000-0000-0000-0000-0000000000b2'
const SHA = 'c'.repeat(64)
const hash = (c: string) => c.repeat(64)
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const portal = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) =>
  (await one<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r

async function dossier(o: { statut?: string; plaque?: string | null } = {}) {
  await asSuper(db)
  return (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, montant_vitrage, client_nom)
    values ($1, $2, $3, now(), 'AXA', 480, 'Ancien Nom') returning id`, ['plaque' in o ? o.plaque : null, T1, o.statut ?? 'Nouveau'])).id
}
async function link(d: string, h = hash('a')) { await as(db, OP); await rpc('issue_client_token', d, h, 7); return h }
async function photo(d: string, slot: string) { await portal(); await rpc('portal_register_photo', d, randomUUID(), slot, SHA, 'Mozilla/5.0 (iPhone)') }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  await db.exec(readFileSync(`${process.cwd()}/supabase/22_portail.sql`, 'utf8'))
  for (const [id, mail] of [[OP, 'op2@x.fr'], [T1, 't2@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
})

describe('portail : accès', () => {
  it('seul le service de portail exécute les fonctions du portail (ni anon, ni connecté, ni technicien)', async () => {
    const d = await dossier()
    for (const who of [null, T1, OP]) {
      await as(db, who)
      expect(await fails(rpc('portal_open', hash('a')))).toMatch(/permission denied/)
      expect(await fails(rpc('portal_state', d))).toMatch(/permission denied/)
      expect(await fails(rpc('portal_save_form', d, '{}'))).toMatch(/permission denied/)
      expect(await fails(rpc('portal_hit', 'x', 5, 60))).toMatch(/permission denied/)
    }
  })
  it('la table de limitation de fréquence est illisible par l\'API', async () => {
    await as(db, OP); expect(await fails(db.query('select * from public.portal_rate'))).toMatch(/permission denied/)
    await as(db, null); expect(await fails(db.query('select * from public.client_photo_reviews'))).toMatch(/permission denied/)
  })
})

describe('portail : jeton', () => {
  it('un lien actif ouvre son dossier ; un jeton inconnu, révoqué, expiré ou mal formé ne donne rien', async () => {
    const d = await dossier(); const h = await link(d)
    await portal()
    expect(await rpc<{ dossier_id: string }>('portal_open', h)).toMatchObject({ dossier_id: d })
    expect(await rpc('portal_open', hash('f'))).toBeNull()
    expect(await rpc('portal_open', 'pas-une-empreinte')).toBeNull()
    expect(await rpc('portal_open', null)).toBeNull()
    await asSuper(db)
    await db.query(`update public.client_tokens set revoked_at = now() where token_hash = $1`, [h])
    await portal(); expect(await rpc('portal_open', h)).toBeNull()
  })
  it('un lien expiré est refusé', async () => {
    const d = await dossier(); const h = await link(d, hash('b'))
    await asSuper(db)
    await db.query(`update public.client_tokens set created_at = now() - interval '10 days', expires_at = now() - interval '1 day' where token_hash = $1`, [h])
    await portal(); expect(await rpc('portal_open', h)).toBeNull()
  })
  it('renvoyer un lien révoque le précédent', async () => {
    const d = await dossier(); const h1 = await link(d, hash('d')); const h2 = await link(d, hash('e'))
    await portal()
    expect(await rpc('portal_open', h1)).toBeNull()
    expect(await rpc('portal_open', h2)).not.toBeNull()
  })
  it('un dossier clôturé ou annulé n\'ouvre plus le portail et refuse les dépôts', async () => {
    const d = await dossier({ plaque: 'AA-111-AA' }); const h = await link(d, hash('1'))
    await asSuper(db); await db.query(`update public.dossiers set statut = 'Clos' where id = $1`, [d])
    await portal()
    expect(await rpc('portal_open', h)).toBeNull()
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_vin', SHA, null))).toMatch(/clôturé/)
    expect(await fails(rpc('portal_save_form', d, '{"nom":"X"}'))).toMatch(/clôturé/)
  })
  it('la visite est comptée', async () => {
    const d = await dossier(); const h = await link(d, hash('2'))
    await portal(); await rpc('portal_open', h); await rpc('portal_open', h)
    await asSuper(db)
    expect((await one<{ use_count: number }>(`select use_count from public.client_tokens where token_hash = $1`, [h])).use_count).toBe(2)
  })
})

describe('portail : ce que le client voit et écrit', () => {
  it('l\'état ne contient que le formulaire et la complétude (ni statut, ni montants, ni technicien)', async () => {
    const d = await dossier(); await portal()
    const s = await rpc<{ form: Record<string, unknown>; completude: Record<string, unknown> }>('portal_state', d)
    expect(Object.keys(s).sort()).toEqual(['completude', 'form'])
    expect(Object.keys(s.form).sort()).toEqual(['adresse', 'assureur', 'contexte_sinistre', 'email', 'immatriculation', 'n_contrat', 'nom', 'prenom', 'telephone', 'vin'])
    expect(JSON.stringify(s)).not.toMatch(/480|"Nouveau"|technicien|montant/i)
  })
  it('enregistre les champs valides, ignore les valeurs vides et les champs inconnus', async () => {
    const d = await dossier(); await portal()
    await rpc('portal_save_form', d, JSON.stringify({ nom: 'Durand', prenom: 'Léa', email: 'LEA@Mail.FR', telephone: '06 12 34 56 78', adresse: '1 rue des Lilas, Lyon',
      immatriculation: 'ab-123-cd', vin: 'vf1abcdefgh123456', assureur: 'MAIF', n_contrat: '123', contexte_sinistre: 'Gravillon', statut: 'Clos', montant_vitrage: 1, technicien_id: T1 }).replace('vf1abcdefgh123456', 'VF1ABCDEFGH123456'))
    await asSuper(db)
    let r = await one<Record<string, unknown>>('select * from public.dossiers where id = $1', [d])
    expect(r).toMatchObject({ client_nom: 'Durand', client_prenom: 'Léa', client_email: 'lea@mail.fr', plaque: 'AB-123-CD', vin: 'VF1ABCDEFGH123456', assureur: 'MAIF', statut: 'Nouveau', contexte_sinistre: 'Gravillon' })
    expect(Number(r.montant_vitrage)).toBe(480)
    await portal(); await rpc('portal_save_form', d, JSON.stringify({ nom: '', adresse: '   ' }))
    await asSuper(db)
    r = await one('select * from public.dossiers where id = $1', [d])
    expect(r).toMatchObject({ client_nom: 'Durand', client_adresse: '1 rue des Lilas, Lyon' })
  })
  it('refuse les valeurs invalides', async () => {
    const d = await dossier(); await portal()
    for (const bad of [{ email: 'pas un mail' }, { telephone: 'abc' }, { immatriculation: '1234' }, { vin: 'IOQ12345678901234' }, { nom: 'x'.repeat(121) }, { contexte_sinistre: 'x'.repeat(4001) }])
      expect(await fails(rpc('portal_save_form', d, JSON.stringify(bad)))).toMatch(/Valeur invalide/)
    expect(await fails(rpc('portal_save_form', d, '[]'))).toMatch(/invalide/)
  })
  it('journalise la saisie sans aucune valeur', async () => {
    const d = await dossier(); await portal()
    await rpc('portal_save_form', d, '{"nom":"Secret Nom","email":"secret@x.fr"}')
    await asSuper(db)
    const rows = (await db.query<{ action: string; details: unknown; user_id: string | null }>(`select action, details, user_id from public.audit_log where dossier_id = $1 and action = 'saisie_client'`, [d])).rows
    expect(rows).toHaveLength(1)
    expect(rows[0].user_id).toBeNull()
    expect(JSON.stringify(rows[0].details)).toBe('{"champs": ["nom", "email"]}'.replace(/: /g, ':').replace(/, /g, ','))
    expect(JSON.stringify(rows)).not.toMatch(/Secret|secret@/)
  })
})

describe('portail : photos et complétude', () => {
  it('une photo déposée est marquée « client » : sans auteur, sans GPS, navigateur conservé', async () => {
    const d = await dossier(); await photo(d, 'cl_vin')
    await asSuper(db)
    const p = await one<Record<string, unknown>>(`select * from public.photos where dossier_id = $1`, [d])
    expect(p).toMatchObject({ origine: 'client', phase: 'client', user_id: null, gps_indisponible: true, step_key: 'cl_vin', sha256: SHA, user_agent: 'Mozilla/5.0 (iPhone)', plaque: 'SANS PLAQUE' })
    expect(p.path_original).toBe(`${d}/${p.id}/original.jpg`)
  })
  it('refuse une pièce inconnue, une empreinte invalide et dépasse-t-on les quotas', async () => {
    const d = await dossier(); await portal()
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'av_face', SHA, null))).toMatch(/Pièce inconnue/)
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_bris_9', SHA, null))).toMatch(/Pièce inconnue/)
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_vin', 'xyz', null))).toMatch(/empreinte/)
    for (let i = 0; i < 4; i++) await photo(d, 'cl_vin')
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_vin', SHA, null))).toMatch(/Trop de photos/)
  })
  it('quota global par dossier (24 photos client)', async () => {
    const d = await dossier()
    for (const s of ['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3']) for (let i = 0; i < 4; i++) await photo(d, s)
    await portal()
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_bris_4', SHA, null))).toMatch(/Limite/)
  })
  it('« x/6 » : VIN, avis d’impôt, mémo et 3 angles ; les photos en plus ne comptent pas', async () => {
    const d = await dossier(); await portal()
    expect((await rpc<{ recus: number; attendus: number }>('portal_state', d) as never as { completude: { recus: number; attendus: number } }).completude).toMatchObject({ recus: 0, attendus: 6 })
    for (const s of ['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1']) await photo(d, s)
    await portal()
    expect((await rpc<{ completude: { recus: number } }>('portal_state', d)).completude.recus).toBe(4)
    for (const s of ['cl_bris_2', 'cl_bris_3', 'cl_bris_4']) await photo(d, s)
    await portal()
    const c = (await rpc<{ completude: { recus: number; slots: { slot: string; photos: number }[] } }>('portal_state', d)).completude
    expect(c.recus).toBe(6); expect(c.slots).toHaveLength(9)
  })
  it('le mémo d\'assurance du client reste invisible du technicien', async () => {
    const d = await dossier(); await photo(d, 'cl_memo_assurance'); await photo(d, 'cl_vin')
    await as(db, T1)
    expect((await db.query<{ step_key: string }>(`select step_key from public.photos where dossier_id = $1`, [d])).rows.map((r) => r.step_key)).not.toContain('cl_memo_assurance')
    await as(db, OP)
    expect((await db.query<{ step_key: string }>(`select step_key from public.photos where dossier_id = $1`, [d])).rows).toHaveLength(2)
  })
})

describe('portail : pré-diagnostic', () => {
  it('l\'interne valide ou demande une autre photo ; le client redépose et repasse « reçue »', async () => {
    const d = await dossier(); await photo(d, 'cl_carte_grise')
    const st = async () => { await as(db, OP); return (await rpc<{ recus: number; slots: { slot: string; statut: string; message?: string }[] }>('client_completude', d)) }
    await new Promise((r) => setTimeout(r, 15)); await as(db, OP); await rpc('review_client_photo', d, 'cl_carte_grise', 'a_refaire', 'Photo floue')
    let c = await st()
    expect(c.slots.find((s) => s.slot === 'cl_carte_grise')).toMatchObject({ statut: 'a_refaire', message: 'Photo floue' }); expect(c.recus).toBe(0)
    await new Promise((r) => setTimeout(r, 15)); await photo(d, 'cl_carte_grise'); c = await st()
    expect(c.slots.find((s) => s.slot === 'cl_carte_grise')).toMatchObject({ statut: 'recue' }); expect(c.recus).toBe(1)
    await new Promise((r) => setTimeout(r, 15)); await as(db, OP); await rpc('review_client_photo', d, 'cl_carte_grise', 'valide')
    c = await st(); expect(c.slots.find((s) => s.slot === 'cl_carte_grise')).toMatchObject({ statut: 'validee' })
  })
  it('on peut demander une photo qui n\'a pas été envoyée', async () => {
    const d = await dossier(); await as(db, OP)
    await rpc('review_client_photo', d, 'cl_vin', 'a_refaire', 'Merci d\'envoyer la plaque VIN')
    const c = await rpc<{ slots: { slot: string; statut: string }[] }>('client_completude', d)
    expect(c.slots.find((s) => s.slot === 'cl_vin')?.statut).toBe('a_refaire')
  })
  it('le message est obligatoire pour une demande, la décision inconnue refusée', async () => {
    const d = await dossier(); await as(db, OP)
    expect(await fails(rpc('review_client_photo', d, 'cl_vin', 'a_refaire', ' '))).toMatch(/Explique/)
    expect(await fails(rpc('review_client_photo', d, 'cl_vin', 'peut-etre', null))).toMatch(/décision/)
    expect(await fails(rpc('review_client_photo', d, 'av_face', 'valide', null))).toBeTruthy()
  })
  it('le technicien ne fait pas de pré-diagnostic et ne lit pas la complétude ; décision tracée sans message', async () => {
    const d = await dossier(); await as(db, T1)
    expect(await fails(rpc('review_client_photo', d, 'cl_vin', 'valide', null))).toMatch(/accès refusé/)
    expect(await fails(rpc('client_completude', d))).toMatch(/accès refusé/)
    await as(db, OP); await rpc('review_client_photo', d, 'cl_vin', 'a_refaire', 'Texte confidentiel du message')
    await asSuper(db)
    const a = await one<{ details: unknown; user_id: string }>(`select details, user_id from public.audit_log where dossier_id = $1 and action = 'diagnostic_photo'`, [d])
    expect(a.user_id).toBe(OP); expect(JSON.stringify(a.details)).not.toMatch(/confidentiel/)
  })
  it('une décision n\'est pas modifiable ni supprimable par l\'API', async () => {
    const d = await dossier(); await as(db, OP); await rpc('review_client_photo', d, 'cl_vin', 'valide', null)
    expect(await fails(db.query(`update public.client_photo_reviews set decision = 'a_refaire', message = 'xxx'`))).toMatch(/permission denied/)
    expect(await fails(db.query(`delete from public.client_photo_reviews`))).toMatch(/permission denied/)
  })
})

describe('portail : limitation de fréquence', () => {
  it('refuse au-delà de la limite, par clé, dans la fenêtre', async () => {
    await portal()
    const r: boolean[] = []
    for (let i = 0; i < 5; i++) r.push(await rpc<boolean>('portal_hit', 'ip:test', 3, 600))
    expect(r).toEqual([true, true, true, false, false])
    expect(await rpc<boolean>('portal_hit', 'ip:autre', 3, 600)).toBe(true)
    expect(await fails(rpc('portal_hit', 'x'.repeat(101), 3, 600))).toMatch(/paramètres/)
  })
})

describe('portail : retour arrière', () => {
  it('down puis up : les fonctions disparaissent puis reviennent, les photos et le journal restent', async () => {
    const d = await dossier(); await photo(d, 'cl_vin')
    await asSuper(db)
    await db.exec(readFileSync(`${process.cwd()}/supabase/down/22_portail.down.sql`, 'utf8'))
    expect((await one<{ n: number }>(`select count(*)::int n from pg_proc where proname like 'portal\\_%' or proname in ('review_client_photo', 'client_completude')`)).n).toBe(0)
    expect((await one<{ n: number }>(`select count(*)::int n from public.photos where dossier_id = $1`, [d])).n).toBe(1)
    await db.exec(readFileSync(`${process.cwd()}/supabase/down/22_portail.down.sql`, 'utf8'))   // rejouable
    await db.exec(readFileSync(`${process.cwd()}/supabase/22_portail.sql`, 'utf8'))
    await db.exec(readFileSync(`${process.cwd()}/supabase/22_portail.sql`, 'utf8'))             // rejouable
    await portal(); expect(await rpc('portal_open', hash('9'))).toBeNull()
  })
})
