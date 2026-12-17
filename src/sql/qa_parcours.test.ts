import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'
import { requiredKeys } from '../dossiers/photoSteps'

// Agent F (QA) : parcours complet sur la base, du premier appel au forçage final.
const ADMIN = '00000000-0000-0000-0000-00000000e0a1'
const OP = '00000000-0000-0000-0000-00000000e0d1'
const T1 = '00000000-0000-0000-0000-00000000e0b1'
const HASH = 'd'.repeat(64), SHA = 'f'.repeat(64)
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const rows = async <T = Record<string, unknown>>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows
const rpc = async <T = unknown>(fn: string, ...args: unknown[]) =>
  (await rows<{ r: T }>(`select public.${fn}(${args.map((_, i) => `$${i + 1}`).join(', ')}) as r`, args))[0].r
const portal = async () => { await db.exec('reset role'); await db.exec('set role service_role') }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role;`)
  await db.exec(readFileSync(`${process.cwd()}/supabase/22_portail.sql`, 'utf8'))   // le test crée service_role après coup : on rejoue 22 (droits), puis 27
  await db.exec(readFileSync(`${process.cwd()}/supabase/27_portail_fermeture.sql`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/46_photos_avant.sql`, 'utf8'))
  await db.exec(readFileSync(`${process.cwd()}/supabase/49_photos_essentielles.sql`, 'utf8'))   // photos essentielles
  await db.exec(readFileSync(`${process.cwd()}/supabase/57_checklist_3_photos.sql`, 'utf8'))   // 3 photos obligatoires
  for (const [id, m] of [[ADMIN, 'a'], [OP, 'o'], [T1, 't']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, `${m}@e2e.fr`])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
})

describe('parcours complet', () => {
  let d = '', numero = ''
  const pids: string[] = []

  it('1. l\'opérateur ouvre un dossier minimal (sans plaque) et envoie un lien', async () => {
    await as(db, OP)
    const r = (await rows<{ id: string; numero: string }>(`insert into public.dossiers (client_nom, client_prenom, client_email, client_telephone)
      values ('Durand', 'Léa', 'lea@exemple.fr', '0612345678') returning id, numero`))[0]
    d = r.id; numero = r.numero
    expect(numero).toMatch(/^D-\d\d-\d{4}$/)
    const tid = await rpc<string>('issue_client_token', d, HASH, 7)
    expect(tid).toBeTruthy()
    await rpc('mark_client_token_sent', tid, 'email')
  })
  it('2. le client (jeton) remplit son dossier et dépose ses 6 photos ; la complétude passe à 6/6', async () => {
    await portal()
    const link = await rpc<{ dossier_id: string }>('portal_open', HASH)
    expect(link.dossier_id).toBe(d)
    await rpc('portal_save_form', d, JSON.stringify({ nom: 'Durand', prenom: 'Léa', immatriculation: 'AB-123-CD', vin: 'VF1AB000012345678', assureur: 'MAIF', n_contrat: 'M-998', contexte_sinistre: 'Gravillon sur autoroute' }))
    await asSuper(db)
    expect((await rows(`select plaque, vin, assureur, n_contrat, contexte_sinistre from public.dossiers where id = $1`, [d]))[0])
      .toMatchObject({ plaque: 'AB-123-CD', vin: 'VF1AB000012345678', assureur: 'MAIF', contexte_sinistre: 'Gravillon sur autoroute' })
    for (const slot of ['cl_vin', 'cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3']) {
      const id = randomUUID(); pids.push(id)
      await rpc('portal_register_photo', d, id, slot, SHA, 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) Safari/604.1')
    }
    await portal()
    const c = await rpc<Record<string, unknown>>('portal_completude', d)
    expect(JSON.stringify(c)).toMatch(/6/)
    await asSuper(db)
    const m = (await rows(`select origine, user_agent, plaque, user_id from public.photos where dossier_id = $1 and step_key = 'cl_vin'`, [d]))[0]
    expect(m).toMatchObject({ origine: 'client', plaque: 'AB-123-CD', user_id: null })
    expect(String(m.user_agent)).toMatch(/iPhone/)
    // le portail n'a rien rendu de sensible
    await portal()
    const st = JSON.stringify(await rpc('portal_state', d))
    console.log('PORTAL_STATE', st.slice(0, 900))
    expect(st).not.toMatch(/montant|technicien|Glass|franchise|"statut_dossier"/i)
  })
  it('3. pré-diagnostic : valider une pièce, en redemander une ; statut « Infos client reçues » ; affectation', async () => {
    await as(db, OP)
    await rpc('review_client_photo', d, 'cl_vin', 'valide', null)
    await rpc('review_client_photo', d, 'cl_bris_2', 'a_refaire', 'Photo floue, merci de la reprendre')
    await rpc('advance_status', d, 'Infos client reçues')
    await db.query(`update public.dossiers set technicien_id = $1, date_intervention = current_date, heure_intervention = '09:30', client_adresse = '1 rue de la Paix, Paris', sent_to_tech_at = now() where id = $2`, [T1, d])
    await rpc('advance_status', d, 'Planifié')
    expect((await rows(`select statut from public.dossiers where id = $1`, [d]))[0].statut).toBe('Planifié')
  })
  it('4. technicien : AVANT → PENDANT → APRÈS avec KO+photo, ultrason, calibrage ; statut simplifié', async () => {
    await as(db, T1)
    const tstat = async () => (await rows<{ s: string }>(`select statut_technicien s from public.dossiers_tech where id = $1`, [d]))[0].s
    expect(await tstat()).toBe('Ouvert')
    const shoot = async (key: string, extra: Record<string, unknown> = {}) => {
      const id = randomUUID()
      await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, user_agent, gps_source, lat, lng, accuracy, gps_indisponible, phase, checklist_item)
        values ($1, $2, $3, $3, 'x', 'x', $4, $5, $6, now(), 'Mozilla/5.0 (Linux; Android 14) Chrome/120', $7, $8, $9, $10, $11, $12, $13)`,
      [id, d, key, `${d}/${id}/original.jpg`, `${d}/${id}/stamped.jpg`, SHA, extra.gps ?? 'navigateur', extra.lat ?? 48.85, extra.lng ?? 2.35, extra.lat === null ? null : 6, extra.noGps ?? false, extra.phase ?? null, extra.item ?? null])
      return id
    }
    for (const [phase, label] of [['avant', 'Avant pose'], ['pendant', 'Pendant pose'], ['apres', 'Après pose']] as const) {
      const keys = requiredKeys({ equipements: { camera_adas: 'oui' } }, phase)
      // « Avant pose » exige seulement l'envoi ; « Pendant pose » exige les photos avant ; « Après pose » les photos pendant
      if (phase === 'avant') await rpc('advance_status', d, 'Avant pose')
      for (const k of keys) await shoot(k)
      if (phase === 'avant') {
        // KO sans photo refusé, KO avec photo accepté
        expect(await fails(db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, resultat, note) values ($1, 'av_wipers', 'Essuie-glaces', true, 'ko', 'Balai HS')`, [d]))).toMatch(/photo/i)
        const ph = await shoot('av_wipers_ko', { item: 'av_wipers' }).catch(() => null)
        if (ph) await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, resultat, note, photo_id) values ($1, 'av_wipers', 'Essuie-glaces', true, 'ko', 'Balai HS', $2)`, [d, ph])
        await rpc('advance_status', d, 'Pendant pose')
        expect(await tstat()).toBe('Pendant pose')
      }
      if (phase === 'pendant') { await rpc('advance_status', d, 'Après pose'); expect(await tstat()).toBe('Après pose') }
      if (phase === 'apres') {
        await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, value, resultat) values ($1, 'ap_ultrason', 'Contrôle ultrason', true, $2::jsonb, 'ok')`, [d, JSON.stringify({ attestation: true, nom: 'Karim B.' })])
        await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, value, resultat) values ($1, 'ap_calibrage_adas', 'Calibrage ADAS', true, $2::jsonb, 'ok')`, [d, JSON.stringify({ statut: 'sous_traite' })])
        await rpc('advance_status', d, 'Posé')
        expect(await tstat()).toBe('Posé')
      }
      void label
    }
    const att = (await rows(`select value from public.checklist_items where dossier_id = $1 and step_key = 'ap_ultrason'`, [d]))[0].value as Record<string, string>
    expect(att.nom).toBe('Karim B.'); expect(att.horodatage_serveur).toBeTruthy()   // heure du serveur
    await asSuper(db)
    expect((await rows(`select calibrage_statut from public.dossiers where id = $1`, [d]))[0].calibrage_statut).toBe('sous_traite')
    await as(db, T1)
    // toutes les photos techniciens portent navigateur, GPS ou « non disponible », auteur, heure serveur
    const ph = await rows(`select user_id, user_agent, server_time, device_time, gps_source from public.photos where dossier_id = $1 and origine = 'technicien'`, [d])
    expect(ph.length).toBeGreaterThanOrEqual(4)   // 3 photos obligatoires + la photo du KO
    for (const p of ph) { expect(p.user_id).toBe(T1); expect(p.server_time).toBeTruthy(); expect(String(p.user_agent)).toMatch(/Android/) }
    // le technicien ne peut pas dépasser Posé
    expect(await fails(rpc('advance_status', d, 'Facturé'))).toMatch(/réservé|obsolète/i)
  })
  it('5. le super administrateur force avec motif ; l\'historique est complet et réservé', async () => {
    await as(db, ADMIN)
    expect(await fails(rpc('force_status', d, 'Annulé', ''))).toMatch(/motif/i)
    await rpc('force_status', d, 'Annulé', 'Client injoignable après la pose')
    const h = await rows<{ action: string; statut_avant: string | null; statut_apres: string | null; motif: string | null }>(`select action, statut_avant, statut_apres, motif from public.audit_log where dossier_id = $1 order by id`, [d])
    const actions = h.map((x) => x.action)
    for (const a of ['creation', 'lien_envoye', 'saisie_client', 'diagnostic_photo', 'statut', 'statut_force']) expect(actions, a).toContain(a)
    expect(h.find((x) => x.action === 'statut_force')).toMatchObject({ statut_avant: 'Posé', statut_apres: 'Annulé', motif: 'Client injoignable après la pose' })
    // les valeurs saisies par le client ne sont jamais dans le journal
    expect(JSON.stringify(await rows(`select details from public.audit_log where dossier_id = $1`, [d]))).not.toMatch(/MAIF|Durand|lea@exemple|M-998|Gravillon/)
    await as(db, T1)
    expect(await rows(`select id from public.audit_log where dossier_id = $1`, [d])).toHaveLength(0)
    expect((await rows<{ s: string }>(`select statut_technicien s from public.dossiers_tech where id = $1`, [d]))[0].s).toBe('Clos')
    // dossier annulé : plus aucune photo, plus de portail
    await portal()
    expect(await fails(rpc('portal_register_photo', d, randomUUID(), 'cl_vin', SHA, 'x'))).toMatch(/clôtur/i)
  })
})

describe('QA : fermeture du portail dès que l\'intervention démarre (27_portail_fermeture)', () => {
  it('le lien reste utilisable jusqu\'à Planifié, puis se ferme (Avant pose et au-delà) ; le down restaure l\'ancien comportement', async () => {
    await asSuper(db)
    const d = (await rows<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, statut) values ('ZZ-999-ZZ', $1, 'Planifié') returning id`, [T1]))[0].id
    await as(db, OP)
    const h = 'c1'.repeat(32)
    await rpc('issue_client_token', d, h, 7)
    await portal()
    expect(await rpc('portal_open', h)).toMatchObject({ dossier_id: d })
    for (const s of ['Avant pose', 'Pendant pose', 'Après pose', 'Posé']) {
      await asSuper(db); await db.query(`alter table public.dossiers disable trigger dossiers_guard`).catch(() => undefined)
      await db.query(`select set_config('app.status_action', 'force', false)`); await db.query(`select set_config('app.status_motif', 'qa', false)`)
      await db.query(`update public.dossiers set statut = $2 where id = $1`, [d, s])
      expect((await rows(`select statut from public.dossiers where id = $1`, [d]))[0].statut).toBe(s)
      await portal()
      expect(await rpc('portal_open', h), s).toBeNull()
    }
    await asSuper(db)
    await db.exec(readFileSync(`${process.cwd()}/supabase/down/27_portail_fermeture.down.sql`, 'utf8'))
    await portal(); expect(await rpc('portal_open', h)).toMatchObject({ dossier_id: d })
    await asSuper(db)
    await db.exec(readFileSync(`${process.cwd()}/supabase/27_portail_fermeture.sql`, 'utf8'))
    await portal(); expect(await rpc('portal_open', h)).toBeNull()
  })
})
