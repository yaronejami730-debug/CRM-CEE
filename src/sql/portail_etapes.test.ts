import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 41 : parcours guidé du portail (date du sinistre, vitrage opérateur, contrôle serveur de la déclaration, métadonnées de qualité, vue technicien).
const OP = '00000000-0000-0000-0000-00000000f1d1'
const T1 = '00000000-0000-0000-0000-00000000f1b1'
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql']
const SHA = 'c'.repeat(64)
const hash = (c: string) => c.repeat(64)
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const portal = async () => { await db.exec('reset role'); await db.exec('set role service_role') }
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) =>
  (await one<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args)).r
type State = { form: { assureur: string | null; date_sinistre: string | null; vitrage: string }; declared_at: string | null; completude: { recus: number; attendus: number; form_ok: boolean; date_ok: boolean; slots: { slot: string; photos: number; statut: string }[] } }
const state = async (d: string) => { await portal(); return rpc<State>('portal_state', d) }

async function dossier(o: { full?: boolean; vitrage?: string } = {}) {
  await asSuper(db)
  const id = (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, client_nom, client_prenom, client_email, client_telephone, client_adresse, n_contrat, equipements)
    values ('AB-123-CD', $1, 'Nouveau', now(), 'AXA', 'Durand', 'Léa', 'lea@x.fr', '0612345678', '1 rue X', 'C1', '{"camera_adas":"oui"}') returning id`, [T1])).id
  if (o.vitrage) await db.query(`update public.dossiers set vitrage = $2 where id = $1`, [id, o.vitrage])
  if (o.full) {
    for (const s of ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3']) await photo(id, s)
    await portal(); await rpc('portal_save_form', id, '{"date_sinistre":"2026-10-20"}')
  }
  return id
}
async function photo(d: string, slot: string, meta: unknown = null) { await portal(); await rpc('portal_register_photo', d, randomUUID(), slot, SHA, 'UA', meta === null ? null : JSON.stringify(meta)) }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  for (const f of LATER) await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/41_portail_etapes.sql`, 'utf8'))   // rejouable
  for (const [id, mail] of [[OP, 'op41@x.fr'], [T1, 't41@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
})

describe('41 : vitrage et circonstances (colonnes opérateur)', () => {
  it('pare-brise par défaut, six valeurs admises, tableau de mots-clés facultatif', async () => {
    const d = await dossier()
    expect((await one<{ vitrage: string; circonstance_tags: string[] | null }>('select vitrage, circonstance_tags from public.dossiers where id = $1', [d]))).toEqual({ vitrage: 'pare_brise', circonstance_tags: null })
    for (const v of ['vitre_avant_gauche', 'vitre_avant_droite', 'vitre_arriere_gauche', 'vitre_arriere_droite', 'lunette_arriere']) await db.query('update public.dossiers set vitrage = $2 where id = $1', [d, v])
    expect(await fails(db.query(`update public.dossiers set vitrage = 'toit' where id = $1`, [d]))).toMatch(/vitrage/)
    await db.query(`update public.dossiers set circonstance_tags = array['gravillon', 'autoroute'] where id = $1`, [d])
  })
  it('le client lit le vitrage mais ne l\'écrit pas ; contexte_sinistre n\'est plus accepté', async () => {
    const d = await dossier({ vitrage: 'lunette_arriere' })
    const s = await state(d)
    expect(Object.keys(s.form).sort()).toEqual(['assureur', 'date_sinistre', 'vitrage'])
    expect(s.form.vitrage).toBe('lunette_arriere')
    await portal(); await rpc('portal_save_form', d, '{"vitrage":"pare_brise","contexte_sinistre":"Gravillon","assureur":"MAIF"}')
    await asSuper(db)
    expect(await one('select vitrage, contexte_sinistre, assureur from public.dossiers where id = $1', [d])).toEqual({ vitrage: 'lunette_arriere', contexte_sinistre: null, assureur: 'MAIF' })
    const a = await one<{ details: { champs: string[] } }>(`select details from public.audit_log where dossier_id = $1 and action = 'saisie_client'`, [d])
    expect(a.details.champs).toEqual(['assureur'])
  })
})

describe('41 : date du sinistre', () => {
  it('enregistrée en ISO, journalisée sans valeur, jamais effacée par une chaîne vide', async () => {
    const d = await dossier(); await portal()
    expect((await state(d)).completude.date_ok).toBe(false)
    await portal(); await rpc('portal_save_form', d, '{"date_sinistre":"2026-10-20"}')
    const s = await state(d)
    expect(s.form.date_sinistre).toBe('2026-10-20'); expect(s.completude.date_ok).toBe(true)
    await portal(); await rpc('portal_save_form', d, '{"date_sinistre":""}')
    expect((await state(d)).form.date_sinistre).toBe('2026-10-20')
    await asSuper(db)
    const a = await one<{ details: { champs: string[] } }>(`select details from public.audit_log where dossier_id = $1 and action = 'saisie_client' order by id limit 1`, [d])
    expect(a.details.champs).toEqual(['date_sinistre'])
  })
  it('refuse le futur, plus de 2 ans, une date invalide', async () => {
    const d = await dossier(); await portal()
    expect(await fails(rpc('portal_save_form', d, '{"date_sinistre":"2099-01-01"}'))).toMatch(/futur/)
    expect(await fails(rpc('portal_save_form', d, '{"date_sinistre":"2020-01-01"}'))).toMatch(/Vérifiez la date/)
    expect(await fails(rpc('portal_save_form', d, '{"date_sinistre":"2026-13-45"}'))).toMatch(/date valide/)
    expect(await fails(rpc('portal_save_form', d, '{"date_sinistre":"hier"}'))).toMatch(/date valide/)
    expect((await state(d)).form.date_sinistre).toBeNull()
  })
  it('aujourd\'hui (heure de Paris) est accepté', async () => {
    const d = await dossier(); await asSuper(db)
    const today = (await one<{ t: string }>(`select timezone('Europe/Paris', now())::date::text as t`)).t
    await portal(); await rpc('portal_save_form', d, JSON.stringify({ date_sinistre: today }))
    expect((await state(d)).form.date_sinistre).toBe(today)
  })
})

describe('41 : déclaration et avance automatique', () => {
  it('« Infos client reçues » exige aussi la date', async () => {
    const d = await dossier()
    for (const s of ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3']) await photo(d, s)
    await portal()
    expect(await rpc('portal_auto_advance', d)).toBe('Nouveau')
    await rpc('portal_save_form', d, '{"date_sinistre":"2026-10-20"}')
    expect(await rpc('portal_auto_advance', d)).toBe('Infos client reçues')
  })
  it('portal_declare refuse tant qu\'il manque la date, une pièce ou qu\'une pièce est à refaire ; puis idempotente', async () => {
    const d = await dossier(); await portal()
    expect(await fails(rpc('portal_declare', d))).toMatch(/date du sinistre/)
    await rpc('portal_save_form', d, '{"date_sinistre":"2026-10-20"}')
    expect(await fails(rpc('portal_declare', d))).toBe("Il manque : la carte grise, l'attestation d'assurance, la photo gros plan, la photo plan large, la photo intérieur.")
    for (const s of ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2']) await photo(d, s)
    await portal(); expect(await fails(rpc('portal_declare', d))).toBe("Il manque : la photo intérieur.")
    await photo(d, 'cl_bris_3')
    await new Promise((r) => setTimeout(r, 15)); await as(db, OP); await rpc('review_client_photo', d, 'cl_bris_2', 'a_refaire', 'Trop floue')
    await portal(); expect(await fails(rpc('portal_declare', d))).toBe('Il manque : la photo gros plan.')
    await new Promise((r) => setTimeout(r, 15)); await photo(d, 'cl_bris_2')
    await portal()
    const r1 = await rpc<{ premiere: boolean; declared_at: string }>('portal_declare', d)
    expect(r1.premiere).toBe(true)
    const r2 = await rpc<{ premiere: boolean }>('portal_declare', d)
    expect(r2.premiere).toBe(false)
    expect((await state(d)).declared_at).toBeTruthy()
  })
  it('déclaration refusée sans assureur', async () => {
    const d = await dossier({ full: true }); await asSuper(db)
    await db.query(`update public.dossiers set assureur = null where id = $1`, [d])
    await portal(); expect(await fails(rpc('portal_declare', d))).toMatch(/compagnie d'assurance/)
  })
})

describe('41 : réinitialisation', () => {
  it('efface la date du sinistre, garde le vitrage', async () => {
    const d = await dossier({ full: true, vitrage: 'vitre_avant_gauche' })
    await portal(); await rpc('portal_reset', d, OP)
    await asSuper(db)
    expect(await one('select date_sinistre, vitrage, client_declared_at from public.dossiers where id = $1', [d])).toEqual({ date_sinistre: null, vitrage: 'vitre_avant_gauche', client_declared_at: null })
    expect((await state(d)).completude.recus).toBe(0)
  })
})

describe('41 : métadonnées de qualité des photos', () => {
  it('enregistre dimensions, mode et contrôles (clés filtrées, nombres bornés) ; sans métadonnées, rien', async () => {
    const d = await dossier({ vitrage: 'lunette_arriere' })
    await photo(d, 'cl_bris_2', { w: 2400, h: 1800, mode: 'galerie', nettete: 0.12, lumi: 999, crames: 0.03, alertes: ['flou', 'inconnue', 'sombre'], quand_meme: true, source_px: [4032, 3024], evil: 'x', vitrage: 'pare_brise' })
    await photo(d, 'cl_bris_1')
    await asSuper(db)
    const rows = (await db.query<{ step_key: string; step_label: string; width: number | null; height: number | null; capture_mode: string | null; qualite: Record<string, unknown> | null }>(
      `select step_key, step_label, width, height, capture_mode, qualite from public.photos where dossier_id = $1 order by step_key`, [d])).rows
    expect(rows[0]).toMatchObject({ step_key: 'cl_bris_1', step_label: 'Plan large (client)', width: null, capture_mode: null, qualite: null })
    expect(rows[1]).toMatchObject({ step_key: 'cl_bris_2', step_label: 'Gros plan de l’impact (client)'.replace('’', "'"), width: 2400, height: 1800, capture_mode: 'galerie' })
    expect(rows[1].qualite).toEqual({ nettete: 0.12, lumi: 255, crames: 0.03, alertes: ['flou', 'sombre'], quand_meme: true, source_px: [4032, 3024], vitrage: 'lunette_arriere' })
  })
  it('métadonnées trop lourdes ou mal typées : ignorées, la photo passe quand même', async () => {
    const d = await dossier()
    await photo(d, 'cl_bris_3', { note: 'x'.repeat(3000) })
    await photo(d, 'cl_bris_4', { w: 'grand', mode: 'drone', alertes: 'flou' })
    await asSuper(db)
    const rows = (await db.query<{ step_label: string; qualite: unknown; width: number | null }>(`select step_label, qualite, width from public.photos where dossier_id = $1 order by step_key`, [d])).rows
    expect(rows.map((r) => r.step_label)).toEqual(['Intérieur (client)', 'Photo supplémentaire (client) 1'])
    expect(rows.map((r) => r.qualite)).toEqual([null, { vitrage: 'pare_brise' }]); expect(rows[1].width).toBeNull()
  })
  it('l\'ancienne signature à 5 paramètres n\'existe plus seule (pas d\'ambiguïté) et le plafond par dossier passe à 30', async () => {
    const n = (await one<{ n: number }>(`select count(*)::int n from pg_proc where proname = 'portal_register_photo'`)).n
    expect(n).toBe(1)
    const d = await dossier()
    for (const s of ['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3', 'cl_bris_4', 'cl_bris_5']) for (let i = 0; i < 4; i++) await photo(d, s)
    for (let i = 0; i < 2; i++) await photo(d, 'cl_bris_6')
    expect(await fails(photo(d, 'cl_bris_6'))).toMatch(/Limite/)
  })
})

describe('41 : technicien et suivi', () => {
  it('la vue du technicien expose le vitrage, en dernière colonne', async () => {
    const d = await dossier({ vitrage: 'vitre_arriere_droite' })
    await as(db, T1)
    const r = await one<Record<string, unknown>>('select * from public.dossiers_tech where id = $1', [d])
    expect(r.vitrage).toBe('vitre_arriere_droite')
    const keys = Object.keys(r); expect(keys[keys.length - 1]).toBe('vitrage')
    expect(Object.keys(r)).not.toEqual(expect.arrayContaining(['assureur', 'client_email', 'montant_vitrage']))
  })
  it('suivi : calibrage « non requis » dès que le vitrage n\'est pas le pare-brise, même avec caméra ADAS', async () => {
    const h1 = hash('5'), h2 = hash('6')
    const d1 = await dossier({ full: true }), d2 = await dossier({ full: true, vitrage: 'lunette_arriere' })
    await portal()
    await rpc('issue_suivi_token', d1, h1, 400); await rpc('issue_suivi_token', d2, h2, 400)
    const cal = async (h: string) => (await rpc<{ etapes: { key: string; etat: string }[] }>('portal_suivi', h)).etapes.find((e) => e.key === 'calibrage')!.etat
    expect(await cal(h1)).toBe('a_venir')
    expect(await cal(h2)).toBe('non_requis')
  })
})
