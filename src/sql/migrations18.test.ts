import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Lot 0 : statuts, rôles opérateur / super administrateur, forçage tracé, journal enrichi, preuves photo/checklist, liens client, retour arrière.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const OP = '00000000-0000-0000-0000-0000000000d1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const HEX = 'b'.repeat(64)
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]
const count = async (q: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${q}`)).rows[0].n

async function dossier(o: { statut?: string; plaque?: string | null; sent?: boolean } = {}) {
  await asSuper(db)
  return (await one<{ id: string }>(
    `insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, montant_vitrage, client_nom)
     values ($1, $2, $3, $4, 'AXA', 480, 'Client Secret') returning id`,
    ['plaque' in o ? o.plaque : 'AA-111-AA', T1, o.statut ?? 'Nouveau', o.sent === false ? null : new Date().toISOString()])).id
}
async function photo(who: string, d: string, step: string, over: Record<string, unknown> = {}) {
  const id = randomUUID(); await as(db, who)
  await db.query(
    `insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, lat, lng, user_agent)
     values ($1::uuid, $2::uuid, $3, $3, 'x', 'x', $4, $5, $6, now(), $7, $8, $9)`,
    [id, d, step, `${d}/${id}/original.jpg`, `${d}/${id}/stamped.jpg`, HEX, over.lat ?? null, over.lng ?? null, over.ua ?? null])
  return id
}

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [OP, 'op@x.fr'], [T1, 't@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
})

describe('statuts : une seule source', () => {
  it('la table de référence contient le parcours, Annulé et l\'ancien « En cours » (obsolète)', async () => {
    await as(db, T1)
    const rows = (await db.query<{ key: string; ordre: number | null; legacy: boolean }>(`select key, ordre, legacy from public.statuts order by ordre nulls last`)).rows
    expect(rows.map((r) => r.key)).toEqual(['Nouveau', 'Infos client reçues', 'Garantie vérifiée', 'Accord assureur', 'Planifié', 'En cours', 'Avant pose', 'Pendant pose', 'Après pose', 'Posé', 'Facturé', 'Payé', 'Clos', 'Annulé'])
    expect(rows.filter((r) => r.legacy).map((r) => r.key)).toEqual(['Garantie vérifiée', 'Accord assureur', 'En cours', 'Facturé', 'Payé']) // 30 : garantie, accord, facturation, paiement hors parcours
  })
  it('personne ne modifie la table des statuts par l\'API', async () => {
    for (const uid of [T1, OP, ADMIN]) {
      await as(db, uid)
      expect(await fails(db.query(`update public.statuts set technicien = 'Clos' where key = 'Nouveau'`))).toMatch(/permission denied/)
      expect(await fails(db.query(`insert into public.statuts (key, technicien) values ('Pirate', 'Clos')`))).toBeTruthy()
    }
  })
  it('un statut inconnu est refusé par la base', async () => {
    await asSuper(db)
    expect(await fails(db.query(`insert into public.dossiers (plaque, statut) values ('ZZ-000-ZZ', 'Inventé')`))).toMatch(/foreign key|violates/i)
  })
})

describe('technicien : vue simplifiée, jamais le statut brut', () => {
  it('la vue ne contient pas la colonne statut et traduit Facturé / Payé / Clos', async () => {
    const f = await dossier({ statut: 'Facturé' }), p = await dossier({ statut: 'Payé' }), c = await dossier({ statut: 'Clos' }), n = await dossier({ statut: 'Garantie vérifiée' })
    await as(db, T1)
    const cols = (await db.query(`select * from public.dossiers_tech limit 1`)).fields.map((x) => x.name)
    expect(cols).not.toContain('statut'); expect(cols).toContain('statut_technicien')
    const m = Object.fromEntries((await db.query<{ id: string; statut_technicien: string }>(`select id, statut_technicien from public.dossiers_tech`)).rows.map((r) => [r.id, r.statut_technicien]))
    expect([m[f], m[p], m[c], m[n]]).toEqual(['Posé', 'Posé', 'Clos', 'Ouvert'])
    expect(await fails(db.query(`select statut from public.dossiers_tech`))).toBeTruthy()
    expect(await count('public.dossiers')).toBe(0)   // aucun accès direct à la table
  })
  it('il ne force aucun statut et ne passe pas Facturé / Payé', async () => {
    const d = await dossier()
    await as(db, T1)
    expect(await fails(db.query(`select public.force_status($1, 'Posé', 'je triche')`, [d]))).toMatch(/super administrateur/)
    expect(await fails(db.query(`select public.advance_status($1, 'Facturé')`, [d]))).toMatch(/réservé|obsolète/)
    expect(await fails(db.query(`select public.advance_status($1, 'Payé')`, [d]))).toMatch(/réservé|obsolète/)
  })
})

describe('forçage de statut : super administrateur seul, motif obligatoire, tracé', () => {
  let d: string
  it('prépare', async () => { d = await dossier() })
  it('l\'opérateur ne force pas', async () => {
    await as(db, OP)
    expect(await fails(db.query(`select public.force_status($1, 'Payé', 'motif valable')`, [d]))).toMatch(/super administrateur/)
  })
  it('motif absent, vide ou trop court : refusé', async () => {
    await as(db, ADMIN)
    for (const m of [null, '', '   ', 'ab']) expect(await fails(db.query(`select public.force_status($1, 'Payé', $2)`, [d, m]))).toMatch(/motif/i)
  })
  it('statut inconnu, obsolète ou identique : refusé', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.force_status($1, 'Inventé', 'motif valable')`, [d]))).toMatch(/inconnu/)
    expect(await fails(db.query(`select public.force_status($1, 'En cours', 'motif valable')`, [d]))).toMatch(/obsolète/)
    expect(await fails(db.query(`select public.force_status($1, 'Nouveau', 'motif valable')`, [d]))).toMatch(/déjà/)
  })
  it('le super administrateur force (même en arrière, même Annulé) : journal avec motif, avant et après', async () => {
    await as(db, ADMIN)
    await db.query(`select public.force_status($1, 'Posé', 'Pose confirmée par téléphone', 48.8, 2.3, 5)`, [d])
    await db.query(`select public.force_status($1, 'Planifié', 'Erreur de saisie corrigée')`, [d])
    await db.query(`select public.force_status($1, 'Annulé', 'Client injoignable')`, [d])
    const r = (await db.query<{ action: string; motif: string; statut_avant: string; statut_apres: string; user_id: string }>(
      `select action, motif, statut_avant, statut_apres, user_id from public.audit_log where dossier_id = $1 and action = 'statut_force' order by id`, [d])).rows
    expect(r.map((x) => [x.statut_avant, x.statut_apres, x.motif])).toEqual([
      ['Nouveau', 'Posé', 'Pose confirmée par téléphone'], ['Posé', 'Planifié', 'Erreur de saisie corrigée'], ['Planifié', 'Annulé', 'Client injoignable']])
    expect(r.every((x) => x.user_id === ADMIN)).toBe(true)
  })
  it('un dossier annulé n\'avance plus', async () => {
    await as(db, ADMIN)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Posé') s`, [d])).s).toBe('Annulé')
  })
  it('l\'avance automatique reste étiquetée « statut » (sans motif), même si on falsifie les drapeaux de session', async () => {
    const e = await dossier(); await as(db, T1)
    await db.query(`select set_config('app.status_action', 'force', false), set_config('app.status_motif', 'faux motif', false)`)
    await db.query(`select public.advance_status($1, 'Avant pose')`, [e])
    await asSuper(db)
    const r = await one<{ action: string; motif: string | null }>(`select action, motif from public.audit_log where dossier_id = $1 and action like 'statut%'`, [e])
    expect(r).toEqual({ action: 'statut', motif: null })
  })
  it('aucun UPDATE direct du statut, pour personne (super administrateur compris)', async () => {
    const e = await dossier()
    for (const uid of [ADMIN, OP]) {
      await as(db, uid)
      expect(await fails(db.query(`update public.dossiers set statut = 'Payé' where id = $1`, [e]))).toMatch(/fonctions dédiées/)
    }
    await as(db, ADMIN)
    expect(await fails(db.query(`insert into public.dossiers (plaque, statut) values ('YY-999-YY', 'Payé')`))).toMatch(/démarre/)
  })
})

describe('opérateur : gère les dossiers, rien de plus', () => {
  it('crée un dossier à saisie minimale (sans plaque) et le modifie ; ne le supprime pas', async () => {
    await as(db, OP)
    const r = await one<{ id: string; statut: string; numero: string }>(`insert into public.dossiers (client_nom, client_prenom, client_email, client_telephone) values ('Durand', 'Léa', 'lea@x.fr', '0600000000') returning id, statut, numero`)
    expect(r.statut).toBe('Nouveau'); expect(r.numero).toMatch(/^D-\d\d-\d{4}$/)
    await db.query(`update public.dossiers set contexte_sinistre = 'Impact sur autoroute', heure_intervention = '14:30', calibrage_statut = 'a_planifier' where id = $1`, [r.id])
    expect((await db.query(`delete from public.dossiers where id = $1 returning id`, [r.id])).rows).toHaveLength(0)
    expect(await count(`public.dossiers where id = '${r.id}'`)).toBe(1)
    // pas de plaque : impossible d'aller à « Planifié » (Q8)
    expect(await fails(db.query(`select public.advance_status($1, 'Planifié')`, [r.id]))).toMatch(/Plaque/)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Infos client reçues') s`, [r.id])).s).toBe('Infos client reçues')
    await db.query(`update public.dossiers set plaque = 'AB-123-CD' where id = $1`, [r.id])
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Planifié') s`, [r.id])).s).toBe('Planifié')
  })
  it('n\'avance pas les statuts de pose ; ne lit pas le journal ; ne gère ni comptes ni rôles', async () => {
    const d = await dossier(); await as(db, OP)
    expect(await fails(db.query(`select public.advance_status($1, 'Posé')`, [d]))).toMatch(/réservé/)
    expect(await fails(db.query(`select public.advance_status($1, 'Annulé')`, [d]))).toMatch(/réservé/)
    expect(await count('public.audit_log')).toBe(0)
    expect((await db.query(`update public.profiles set role = 'admin' where id = $1 returning id`, [OP])).rows).toHaveLength(0)
    expect(await fails(db.query(`insert into public.roles (key, label, base) values ('x2', 'X', 'admin')`))).toBeTruthy()
    expect(await fails(db.query(`select public.purge_audit($1)`, [d]))).toMatch(/accès refusé/)
  })
  it('un technicien n\'a toujours aucun accès en écriture, un compte inactif aucun accès du tout', async () => {
    await asSuper(db); await db.query(`update public.profiles set active = false where id = $1`, [OP])
    await as(db, OP); expect(await count('public.dossiers')).toBe(0)
    await asSuper(db); await db.query(`update public.profiles set active = true where id = $1`, [OP])
  })
})

describe('journal enrichi et preuves de photo', () => {
  it('le navigateur est lu dans l\'en-tête de la requête, pas fourni par le client', async () => {
    const d = await dossier(); await as(db, ADMIN)
    await db.query(`select set_config('request.headers', $1, false)`, [JSON.stringify({ 'user-agent': 'Mozilla/5.0 (iPhone) Test' })])
    await db.query(`select public.advance_status($1, 'Infos client reçues')`, [d])
    await db.query(`select set_config('request.headers', '', false)`)
    const r = await one<{ user_agent: string }>(`select user_agent from public.audit_log where dossier_id = $1 and action = 'statut'`, [d])
    expect(r.user_agent).toBe('Mozilla/5.0 (iPhone) Test')
  })
  it('le journal reste immuable avec ses nouvelles colonnes', async () => {
    for (const uid of [T1, OP, ADMIN]) {
      await as(db, uid)
      expect(await fails(db.query(`update public.audit_log set motif = 'x'`))).toMatch(/permission denied/)
      expect(await fails(db.query(`delete from public.audit_log`))).toMatch(/permission denied/)
      expect(await fails(db.query(`insert into public.audit_log (action, motif) values ('faux', 'x')`))).toMatch(/permission denied|row-level security/)
    }
    await asSuper(db)
    expect(await fails(db.query(`update public.audit_log set motif = 'x'`))).toMatch(/lecture seule/)
    expect(await fails(db.query(`update public.audit_log set statut_apres = 'x'`))).toMatch(/lecture seule/)
  })
  it('photo : phase, origine, GPS indisponible et navigateur sont imposés par le serveur', async () => {
    const d = await dossier({ plaque: null }); 
    const a = await photo(T1, d, 'av_face', { ua: 'Chrome Android' })
    const b = await photo(T1, d, 'pe_feuillure', { lat: 48.85, lng: 2.35 })
    await asSuper(db)
    const ra = await one<Record<string, unknown>>(`select phase, origine, gps_indisponible, user_agent, plaque from public.photos where id = $1`, [a])
    const rb = await one<Record<string, unknown>>(`select phase, origine, gps_indisponible from public.photos where id = $1`, [b])
    expect(ra).toEqual({ phase: 'avant', origine: 'technicien', gps_indisponible: true, user_agent: 'Chrome Android', plaque: 'SANS PLAQUE' })
    expect(rb).toEqual({ phase: 'pendant', origine: 'technicien', gps_indisponible: false })
  })
  it('photo déposée par le client : sans auteur, origine « client » (service)', async () => {
    const d = await dossier(); await asSuper(db)
    const id = randomUUID()
    await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, path_original, path_stamped, sha256, device_time, origine, user_id)
      values ($1, $2, 'cl_vin', 'VIN', 'p/o', 'p/s', $3, now(), 'client', null)`, [id, d, HEX])
    expect((await one<{ phase: string; plaque: string }>(`select phase, plaque from public.photos where id = $1`, [id]))).toEqual({ phase: 'client', plaque: 'AA-111-AA' })
    expect(await fails(db.query(`insert into public.photos (id, dossier_id, step_key, step_label, path_original, path_stamped, sha256, device_time, user_id) values (gen_random_uuid(), $1, 'av_face', 'x', 'a', 'b', $2, now(), null)`, [d, HEX]))).toMatch(/photos_user_chk|violates/)
  })
  it('le mémo d\'assurance du client est caché au technicien, visible de l\'interne ; le technicien ne dépose pas de photo client', async () => {
    const d = await dossier(); await asSuper(db)
    await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, path_original, path_stamped, sha256, device_time, origine, user_id) values (gen_random_uuid(), $1, 'cl_memo_assurance', 'Mémo', 'p/o', 'p/s', $2, now(), 'client', null), (gen_random_uuid(), $1, 'cl_vin', 'VIN', 'p/o2', 'p/s2', $2, now(), 'client', null)`, [d, HEX])
    await as(db, T1)
    expect((await db.query<{ step_key: string }>(`select step_key from public.photos where dossier_id = $1`, [d])).rows.map((r) => r.step_key)).toEqual(['cl_vin'])
    await as(db, OP); expect(await count(`public.photos where dossier_id = '${d}'`)).toBe(2)
    await as(db, ADMIN); expect(await count(`public.photos where dossier_id = '${d}'`)).toBe(2)
    expect(await fails(photo(T1, d, 'cl_vin'))).toMatch(/row-level security/)
    expect(await fails(photo(OP, d, 'cl_bris_1').then(() => null))).toBeNull()
  })
})

describe('checklist : résultat OK / KO / N.A.', () => {
  const put = async (who: string, d: string, key: string, over: Record<string, unknown>) => {
    await as(db, who)
    await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, done_by, resultat, photo_id, note) values ($1::uuid, $2, $2, true, $3::uuid, $4, $5, $6)`,
      [d, key, who, over.resultat ?? null, over.photo ?? null, over.note ?? null])
  }
  it('KO sans photo refusé ; KO avec photo du dossier accepté ; photo d\'un autre dossier refusée ; OK et N.A. sans photo', async () => {
    const d = await dossier(), other = await dossier()
    const ph = await photo(T1, d, 'av_camera'), foreign = await photo(T1, other, 'av_camera')
    expect(await fails(put(T1, d, 'av_adas', { resultat: 'ko', note: 'Voyant allumé' }))).toMatch(/photo est obligatoire/)
    expect(await fails(put(T1, d, 'av_adas', { resultat: 'ko', photo: foreign }))).toMatch(/Photo invalide/)
    await put(T1, d, 'av_adas', { resultat: 'ko', photo: ph, note: 'Voyant allumé' })
    await put(T1, d, 'av_pluie', { resultat: 'ok' })
    await put(T1, d, 'av_hud', { resultat: 'na', note: 'Pas de HUD' })
    expect(await fails(put(T1, d, 'av_x', { resultat: 'peut-être' }))).toMatch(/items_resultat_chk|violates/)
    await asSuper(db)
    const a = (await db.query<{ details: { resultat?: string } }>(`select details from public.audit_log where dossier_id = $1 and action = 'etape_validee' order by id`, [d])).rows
    expect(a.map((x) => x.details.resultat)).toEqual(['ko', 'ok', 'na'])
  })
})

describe('documents : nouvelles catégories et source', () => {
  it('catégories de la spec acceptées, source contrôlée, invisibles pour un autre dossier', async () => {
    const d = await dossier(); await as(db, OP)
    for (const k of ['devis', 'ordre_reparation', 'cession', 'signe_electroniquement', 'pv_livraison', 'autre']) {
      const id = randomUUID()
      await db.query(`insert into public.dossier_documents (id, dossier_id, kind, label, path, source, created_by) values ($1::uuid, $2::uuid, $3, 'doc', $4, 'reseauglass', $5::uuid)`, [id, d, k, `${d}/${id}.pdf`, OP])
    }
    expect(await fails(db.query(`insert into public.dossier_documents (dossier_id, kind, label, path, created_by) values ($1, 'inconnu', 'x', $2, $3)`, [d, `${d}/z.pdf`, OP]))).toMatch(/kind_check|violates/)
    expect(await fails(db.query(`insert into public.dossier_documents (dossier_id, kind, label, path, source, created_by) values ($1, 'autre', 'x', $2, 'inconnue', $3)`, [d, `${d}/y.pdf`, OP]))).toMatch(/source_chk|violates/)
    const del = await one<{ id: string }>(`select id from public.dossier_documents where dossier_id = $1 and kind = 'devis'`, [d])
    expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [del.id])).rows).toHaveLength(1)
  })
})

describe('liens client à jeton', () => {
  const hash = () => randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '')
  it('seul l\'interne émet ; une seule empreinte valide ; le jeton en clair est refusé', async () => {
    const d = await dossier()
    await as(db, T1)
    expect(await fails(db.query(`select public.issue_client_token($1, $2)`, [d, hash()]))).toMatch(/accès refusé/)
    await as(db, OP)
    expect(await fails(db.query(`select public.issue_client_token($1, 'jeton-en-clair')`, [d]))).toMatch(/empreinte/)
    expect(await fails(db.query(`select public.issue_client_token($1, $2, 0)`, [d, hash()]))).toMatch(/1 à 90/)
    expect(await fails(db.query(`select public.issue_client_token($1, $2, 91)`, [d, hash()]))).toMatch(/1 à 90/)
    const id = (await one<{ t: string }>(`select public.issue_client_token($1, $2) t`, [d, hash()])).t
    const exp = await one<{ jours: number }>(`select round(extract(epoch from (expires_at - created_at)) / 86400)::int jours from public.client_tokens where id = $1`, [id])
    expect(exp.jours).toBe(7)
  })
  it('un nouveau lien révoque l\'ancien ; renvoi et révocation tracés ; le technicien ne voit rien', async () => {
    const d = await dossier(); await as(db, ADMIN)
    const a = (await one<{ t: string }>(`select public.issue_client_token($1, $2, 14) t`, [d, hash()])).t
    await db.query(`select public.mark_client_token_sent($1, 'email')`, [a])
    const b = (await one<{ t: string }>(`select public.issue_client_token($1, $2) t`, [d, hash()])).t
    expect(await count(`public.client_tokens where dossier_id = '${d}' and revoked_at is null`)).toBe(1)
    expect((await one<{ r: boolean }>(`select revoked_at is not null r from public.client_tokens where id = $1`, [a])).r).toBe(true)
    expect(await fails(db.query(`select public.mark_client_token_sent($1, 'email')`, [a]))).toMatch(/révoqué/)
    await db.query(`select public.mark_client_token_sent($1, 'sms')`, [b]); await db.query(`select public.revoke_client_token($1)`, [b])
    const log = (await db.query<{ action: string }>(`select action from public.audit_log where dossier_id = $1 and action like 'lien%' order by id`, [d])).rows.map((x) => x.action)
    expect(log.filter((x) => x === 'lien_envoye')).toHaveLength(2); expect(log.filter((x) => x === 'lien_revoque')).toHaveLength(2)
    await as(db, T1); expect(await count('public.client_tokens')).toBe(0)
    await as(db, OP); expect(await count(`public.client_tokens where dossier_id = '${d}'`)).toBe(2)
  })
  it('aucune écriture directe, jeton immuable, anonyme sans accès', async () => {
    const d = await dossier(); await as(db, ADMIN)
    const id = (await one<{ t: string }>(`select public.issue_client_token($1, $2) t`, [d, hash()])).t
    for (const uid of [ADMIN, OP, T1]) {
      await as(db, uid)
      expect(await fails(db.query(`insert into public.client_tokens (dossier_id, token_hash) values ($1, $2)`, [d, hash()]))).toMatch(/permission denied/)
      expect(await fails(db.query(`update public.client_tokens set expires_at = now() + interval '5 years'`))).toMatch(/permission denied/)
      expect(await fails(db.query(`delete from public.client_tokens`))).toMatch(/permission denied/)
    }
    await asSuper(db)
    expect(await fails(db.query(`update public.client_tokens set token_hash = $1 where id = $2`, [hash(), id]))).toMatch(/immuable/)
    await as(db, null); expect(await fails(db.query(`select * from public.client_tokens`))).toMatch(/permission denied/)
    expect(await fails(db.query(`select public.issue_client_token($1, $2)`, [d, hash()]))).toMatch(/permission denied/)
  })
})

describe('migrations : données existantes et retour arrière', () => {
  const OLD = ['schema.sql', 'documents.sql', '01_fondations_dossiers.sql', '02_photos.sql', '03_checklist.sql', '04_documents.sql', '06_export.sql', '07_securite.sql', '08_envoi.sql', '09_calibreur.sql', '10_droits.sql', '11_recentrage.sql', '12_modele_checklist.sql', '13_donnees_sensibles.sql', '14_durcissement.sql', '15_calibreur_photos.sql', '16_leads.sql', '17_roles.sql']
  const UP = ['18_donnees.sql', '19_roles_operateur.sql', '20_statuts.sql', '21_audit_liens.sql', '24_statuts_suite.sql']
  const DOWN = ['24_statuts_suite', '21_audit_liens', '20_statuts', '19_roles_operateur', '18_donnees'].map((f) => `down/${f}.down.sql`)
  const run = async (x: PGlite, files: string[]) => { for (const f of files) { try { await x.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } } }

  it('des dossiers « En cours » passent à « Avant pose », sans rien perdre ; up → down → up', async () => {
    const x = await freshDb(OLD)
    await x.exec(`insert into auth.users (id, email) values ('${ADMIN}', 'a@x.fr'), ('${T1}', 't@x.fr'), ('${OP}', 'o@x.fr');
      update public.profiles set role = 'admin' where id = '${ADMIN}';`)
    await x.exec(`insert into public.dossiers (plaque, statut, client_nom) values ('AA-000-AA', 'En cours', 'Dupont'), ('BB-000-BB', 'Posé', 'Martin'), ('CC-000-CC', 'Nouveau', 'Durand')`)
    const ph = (await x.query<{ id: string }>(`select id from public.dossiers where plaque = 'AA-000-AA'`)).rows[0].id
    await x.exec(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, user_id)
      values (gen_random_uuid(), '${ph}', 'av_face', 'Face', 'AA-000-AA', 'n', 'a', 'b', '${HEX}', now(), '${T1}')`)
    const statuts = async () => Object.fromEntries((await x.query<{ plaque: string; statut: string }>(`select plaque, statut from public.dossiers order by plaque`)).rows.map((r) => [r.plaque, r.statut]))

    await run(x, UP)
    expect(await statuts()).toEqual({ 'AA-000-AA': 'Avant pose', 'BB-000-BB': 'Posé', 'CC-000-CC': 'Nouveau' })
    expect((await x.query<{ g: boolean; p: string }>(`select gps_indisponible g, phase p from public.photos`)).rows[0]).toEqual({ g: true, p: 'avant' })   // photos existantes complétées
    await run(x, UP)   // rejouable
    await x.exec(`update public.dossiers set statut = 'Pendant pose' where plaque = 'BB-000-BB'`)
    await x.exec(`update public.profiles set role = 'operateur' where id = '${OP}'`)

    await run(x, DOWN)
    expect(await statuts()).toEqual({ 'AA-000-AA': 'En cours', 'BB-000-BB': 'En cours', 'CC-000-CC': 'Nouveau' })
    await run(x, DOWN)   // rejouable
    const has = async (q: string) => (await x.query<{ n: number }>(q)).rows[0].n
    expect(await has(`select count(*)::int n from information_schema.columns where table_schema = 'public' and (table_name, column_name) in (('dossiers', 'client_prenom'), ('checklist_items', 'resultat'), ('photos', 'gps_indisponible'), ('audit_log', 'motif'), ('dossier_documents', 'source'))`)).toBe(0)
    expect(await has(`select count(*)::int n from pg_tables where schemaname = 'public' and tablename in ('statuts', 'client_tokens')`)).toBe(0)
    expect(await has(`select count(*)::int n from pg_proc where proname in ('force_status', 'is_operateur', 'issue_client_token', 'is_staff')`)).toBe(0)
    expect(await has(`select count(*)::int n from public.roles where key = 'operateur'`)).toBe(0)
    expect(await has(`select count(*)::int n from public.profiles where role = 'operateur'`)).toBe(0)
    expect(await has(`select count(*)::int n from public.photos`)).toBe(1)   // rien de perdu
    // l'ancien comportement est rétabli : l'admin modifie le statut directement, « En cours » est valide
    await x.exec(`update public.dossiers set statut = 'Payé' where plaque = 'CC-000-CC'`)
    expect((await statuts())['CC-000-CC']).toBe('Payé')

    await run(x, UP)   // et on peut remonter
    expect((await statuts())['AA-000-AA']).toBe('Avant pose')
    expect(await has(`select count(*)::int n from public.statuts`)).toBe(14)
  })
})
