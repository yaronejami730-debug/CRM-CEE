import { randomUUID } from 'node:crypto'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Suite de sécurité : chaque test décrit une règle finale, vérifiée sur un vrai Postgres (PGlite) avec les 14 migrations.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const OPER = '00000000-0000-0000-0000-0000000000d1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const T2 = '00000000-0000-0000-0000-0000000000b2'
const CAL = '00000000-0000-0000-0000-0000000000c1'
const CAL2 = '00000000-0000-0000-0000-0000000000c2'
const HEX = 'a'.repeat(64)

let db: PGlite
let cal1Contact: string, cal2Contact: string
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const count = async (q: string) => (await db.query<{ n: number }>(`select count(*)::int n from ${q}`)).rows[0].n
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]

// --- fabrique de données (en superutilisateur) ---
async function dossier(o: { tech?: string; plaque?: string; cal?: string | null; camera?: boolean; statut?: string; sent?: boolean } = {}) {
  await asSuper(db)
  const r = await one<{ id: string }>(
    `insert into public.dossiers (plaque, technicien_id, calibreur_id, equipements, calibrage_requis, statut, sent_to_tech_at, assureur, n_contrat, n_sinistre, franchise, montant_vitrage, client_nom, client_email, client_telephone, client_adresse, date_sinistre, date_declaration, total_assureur)
     values ($1, $2, $3, $4::jsonb, $5, $6, $7, 'AXA', 'CONTRAT-SECRET', 'SIN-SECRET', 150, 480, 'Client Secret', 'secret@client.fr', '0600000000', '1 rue Secrète', '2026-01-05', '2026-01-06', 330) returning id`,
    [o.plaque ?? 'AA-111-AA', o.tech ?? T1, o.cal ?? null, JSON.stringify({ camera_adas: o.camera ? 'oui' : 'non' }), !!o.camera, o.statut ?? 'Nouveau', o.sent === false ? null : new Date().toISOString()])
  return r.id
}
// photo insérée comme l'application le fait (chemins normalisés) ; `who` = rôle qui insère
async function photo(who: string, d: string, step: string, over: Record<string, unknown> = {}) {
  const id = (over.id as string) ?? randomUUID()
  await as(db, who)
  const base = `${d}/${id}`
  await db.query(
    `insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, path_calibreur, sha256, device_time, lat, lng)
     values ($1::uuid, $2::uuid, $3, $3, 'x', 'x', $4, $5, $6, $7, $8, $9, $10)`,
    [id, d, step, over.po ?? `${base}/original.jpg`, over.ps ?? `${base}/stamped.jpg`, 'pc' in over ? over.pc : `${base}/calibreur.jpg`, HEX, over.dt ?? new Date().toISOString(), over.lat ?? 48.85, over.lng ?? 2.35])
  return id
}
async function doc(who: string, d: string, kind: string, over: Record<string, unknown> = {}) {
  const id = randomUUID()
  await as(db, who)
  await db.query(
    `insert into public.dossier_documents (id, dossier_id, kind, label, path, sha256, signed, signer_name, signed_at, numero, created_by)
     values ($1::uuid, $2::uuid, $3, 'doc', $4, $5, $6, $7, $8, $9, $10::uuid)`,
    [id, d, kind, over.path ?? `${d}/${id}.pdf`, 'sha256' in over ? over.sha256 : HEX, over.signed ?? false, over.signer ?? null, over.signedAt ?? null, over.numero ?? null, who])
  return id
}
const item = (who: string, d: string, key: string, over: Record<string, unknown> = {}) => (async () => {
  await as(db, who)
  await db.query(`insert into public.checklist_items (dossier_id, step_key, step_label, done, done_by, done_at, value, note) values ($1::uuid, $2, $2, true, $3::uuid, $4, $5::jsonb, $6)`,
    [d, key, who, over.at ?? new Date().toISOString(), over.value ? JSON.stringify(over.value) : null, over.note ?? null])
})()

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'admin@x.fr'], [OPER, 'oper@x.fr'], [T1, 't1@x.fr'], [T2, 't2@x.fr'], [CAL, 'cal1@x.fr'], [CAL2, 'cal2@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OPER])
  cal1Contact = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal1', 'A', 'Calibreur') returning id`)).id
  cal2Contact = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal2', 'B', 'Calibreur') returning id`)).id
  await db.query(`update public.profiles set role = 'calibreur', contact_id = $2 where id = $1`, [CAL, cal1Contact])
  await db.query(`update public.profiles set role = 'calibreur', contact_id = $2 where id = $1`, [CAL2, cal2Contact])
})

describe('technicien : lecture', () => {
  let d1: string, d2: string
  it('prépare', async () => { d1 = await dossier({ tech: T1, plaque: 'AA-111-AA' }); d2 = await dossier({ tech: T2, plaque: 'BB-222-BB' }) })

  it('chaque technicien ne voit que ses dossiers ; l\'admin voit tout', async () => {
    await as(db, T1); expect(await count(`public.dossiers_tech where id = '${d1}'`)).toBe(1); expect(await count(`public.dossiers_tech where id = '${d2}'`)).toBe(0)
    await as(db, T2); expect(await count(`public.dossiers_tech where id = '${d2}'`)).toBe(1)
    await as(db, ADMIN); expect(await count(`public.dossiers where id in ('${d1}', '${d2}')`)).toBe(2)
  })
  it('le technicien ne lit JAMAIS la table dossiers (assurance, montants, email) : seulement la vue limitée', async () => {
    await as(db, T1)
    expect(await count('public.dossiers')).toBe(0)
    const r = await db.query<Record<string, unknown>>(`select * from public.dossiers_tech where id = $1`, [d1])
    const cols = Object.keys(r.rows[0])
    for (const interdit of ['assureur', 'n_contrat', 'n_sinistre', 'client_email', 'montant_vitrage', 'montant_pose', 'montant_pb_pose', 'montant_calibrage', 'total_assureur', 'date_sinistre', 'franchise_offerte', 'created_by', 'calibreur_id', 'geo_lat']) expect(cols, interdit).not.toContain(interdit)
    expect(JSON.stringify(r.rows[0])).not.toContain('SECRET'.toLowerCase()); expect(JSON.stringify(r.rows[0])).not.toContain('CONTRAT-SECRET'); expect(JSON.stringify(r.rows[0])).not.toContain('secret@client.fr')
    expect(r.rows[0].franchise).toBe('0') // indicateur « renseigné », jamais la valeur (150)
    expect(r.rows[0].client_nom).toBe('Client Secret') // il en a besoin pour intervenir
  })
  it('un compte désactivé ne voit plus rien (vue comprise)', async () => {
    await asSuper(db); await db.query(`update public.profiles set active = false where id = $1`, [T1])
    await as(db, T1); expect(await count('public.dossiers_tech')).toBe(0)
    await asSuper(db); await db.query(`update public.profiles set active = true where id = $1`, [T1])
  })
  it('le technicien ne lit ni le journal d\'audit, ni les exports, ni les contacts, ni les réglages sensibles', async () => {
    await asSuper(db); await db.query(`insert into public.app_settings (key, value) values ('societe', '{"nom":"X"}'), ('retention_months', '120')`)
    await db.query(`insert into public.contacts (nom, prenom) values ('N', 'P')`)
    await as(db, T1)
    expect(await count('public.audit_log')).toBe(0); expect(await count('public.dossier_exports')).toBe(0); expect(await count('public.contacts')).toBe(0)
    expect((await db.query<{ key: string }>(`select key from public.app_settings`)).rows.map((r) => r.key)).toEqual(['societe'])
    expect(await count('public.checklist_templates where not active')).toBe(0)
  })
})

describe('technicien : lecture seule (aucune modification de dossier)', () => {
  let d: string
  it('prépare', async () => { d = await dossier({ tech: T1 }) })
  it('aucune mise à jour directe, aucune création, aucune suppression de dossier', async () => {
    await as(db, T1)
    for (const col of ["client_nom = 'x'", "plaque = 'ZZ-000-ZZ'", "assureur = 'MAIF'", 'franchise = 0', "statut = 'Payé'", 'tech_done_at = now()', "calibration_status = 'calibre'", 'sent_to_calibreur_at = now()', `technicien_id = '${T2}'`]) {
      const r = await db.query(`update public.dossiers set ${col} where id = $1 returning id`, [d]); expect(r.rows, col).toHaveLength(0)
    }
    expect(await fails(db.query(`insert into public.dossiers (plaque, technicien_id) values ('CC-333-CC', $1)`, [T1]))).toMatch(/accès refusé|row-level security/)
    expect((await db.query(`delete from public.dossiers where id = $1 returning id`, [d])).rows).toHaveLength(0)
    await asSuper(db); expect(await count(`public.dossiers where id = '${d}'`)).toBe(1)
  })
  it('falsifier les « drapeaux de session » ne change rien (plus aucun contrôle ne repose dessus)', async () => {
    await as(db, T1)
    await db.query(`select set_config('app.status_rpc', '1', false), set_config('app.cal_rpc', '1', false), set_config('app.audit_purge', '1', false)`)
    expect((await db.query(`update public.dossiers set statut = 'Payé', calibration_status = 'calibre' where id = $1 returning id`, [d])).rows).toHaveLength(0)
    expect(await fails(db.query(`update public.audit_log set action = 'x'`))).toMatch(/permission denied/)
  })
  it('même l\'admin ne peut ni changer le numéro de dossier ni le créateur', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.dossiers set numero = 'X' where id = $1`, [d]))).toMatch(/immuable/)
  })
  it('seul l\'admin peut envoyer au technicien / au calibreur', async () => {
    await as(db, ADMIN)
    await db.query(`update public.dossiers set sent_to_tech_at = now() where id = $1`, [d])
    await as(db, T1)
    expect((await db.query(`update public.dossiers set sent_to_tech_at = null where id = $1 returning id`, [d])).rows).toHaveLength(0)
  })
})

describe('technicien : fonctions (ouvrir, terminer, avancer le statut)', () => {
  let d: string
  it('prépare', async () => { d = await dossier({ tech: T1, camera: false }) })
  it('« ouvert » est horodaté par le serveur ; une seule fois', async () => {
    await as(db, T1); await db.query(`select public.tech_mark($1, true)`, [d])
    const a = (await one<{ t: string }>(`select tech_seen_at::text t from public.dossiers_tech where id = $1`, [d])).t
    await db.query(`select public.tech_mark($1, true)`, [d])
    expect((await one<{ t: string }>(`select tech_seen_at::text t from public.dossiers_tech where id = $1`, [d])).t).toBe(a)
  })
  it('« terminé » exige les photos obligatoires ; position invalide refusée', async () => {
    await as(db, T1)
    expect(await fails(db.query(`select public.tech_mark($1, false, true)`, [d]))).toMatch(/Photos obligatoires/)
    expect(await fails(db.query(`select public.tech_mark($1, false, true, 999, 999, 1)`, [d]))).toMatch(/position invalide/)
  })
  it('avancer en « Pendant pose » / « Après pose » / « Posé » exige des preuves ; les autres statuts sont réservés à l\'admin', async () => {
    await as(db, T1)
    expect(await fails(db.query(`select public.advance_status($1, 'Posé')`, [d]))).toMatch(/manquantes/)
    expect(await fails(db.query(`select public.advance_status($1, 'Pendant pose')`, [d]))).toMatch(/manquantes/)
    expect(await fails(db.query(`select public.advance_status($1, 'Après pose')`, [d]))).toMatch(/manquantes/)
    expect(await fails(db.query(`select public.advance_status($1, 'Payé')`, [d]))).toMatch(/réservé|obsolète/)
    expect(await fails(db.query(`select public.advance_status($1, 'Accord assureur')`, [d]))).toMatch(/réservé|obsolète/)
    expect(await fails(db.query(`select public.advance_status($1, 'Annulé')`, [d]))).toMatch(/réservé/)
    expect(await fails(db.query(`select public.advance_status($1, 'En cours')`, [d]))).toMatch(/obsolète/)
    expect(await fails(db.query(`select public.advance_status($1, 'Posé', 999, 999)`, [d]))).toMatch(/position invalide/)
  })
  it('avec les preuves : « Avant pose », « Pendant pose », « Après pose », « Posé » puis « terminé » passent (plus de cession ni d\'ordre exigés)', async () => {
    await as(db, T1)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Avant pose', 48.8, 2.3, 5) s`, [d])).s).toBe('Avant pose')
    for (const k of ['av_face', 'av_arriere', 'av_cote_g', 'av_cote_d', 'av_dommage_large', 'av_dommage_zoom', 'av_tableau']) await photo(T1, d, k)
    await as(db, T1)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Pendant pose') s`, [d])).s).toBe('Pendant pose')
    for (const k of ['pe_baie', 'pe_coin_hg', 'pe_coin_hd', 'pe_coin_bg', 'pe_coin_bd', 'pe_bord_haut', 'pe_bord_bas', 'pe_ancien', 'pe_feuillure', 'pe_cordon', 'pe_etiquette']) await photo(T1, d, k)
    await as(db, T1)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Après pose') s`, [d])).s).toBe('Après pose')
    for (const k of ['ap_coin_hg', 'ap_coin_hd', 'ap_coin_bg', 'ap_coin_bd', 'ap_bord_haut', 'ap_bord_bas']) await photo(T1, d, k)
    await as(db, T1)
    expect(await fails(db.query(`select public.tech_mark($1, false, true)`, [d]))).toMatch(/Photos obligatoires/) // « ap_finale » manque encore
    await photo(T1, d, 'ap_finale'); await as(db, T1)
    expect((await one<{ s: string }>(`select public.advance_status($1, 'Posé') s`, [d])).s).toBe('Posé')
    await db.query(`select public.tech_mark($1, false, true, 48.8, 2.3, 5)`, [d])
    expect((await one<{ t: boolean }>(`select tech_done_at is not null t from public.dossiers_tech where id = $1`, [d])).t).toBe(true)
  })
  it('l\'avance automatique ne recule jamais ; seul le super administrateur force, par la fonction dédiée', async () => {
    await as(db, T1); expect((await one<{ s: string }>(`select public.advance_status($1, 'Avant pose') s`, [d])).s).toBe('Posé')
    await as(db, ADMIN); await db.query(`select public.force_status($1, 'Nouveau', 'Remise à zéro pour test')`, [d])
  })
  it('un dossier clos n\'accepte plus aucune action du technicien', async () => {
    const c = await dossier({ tech: T1, statut: 'Clos' })
    await as(db, T1)
    expect(await fails(db.query(`select public.tech_mark($1, true)`, [c]))).toMatch(/clôturé/)
    expect(await fails(photo(T1, c, 'av_vin'))).toMatch(/clôturé/)
    expect(await fails(item(T1, c, 'p1_commande'))).toMatch(/clôturé/)
    expect(await fails(doc(OPER, c, 'echange'))).toMatch(/clôturé/)
    expect(await fails(doc(T1, c, 'echange'))).toMatch(/clôturé|row-level security/)
  })
})

describe('photos : preuves', () => {
  let d: string
  it('prépare', async () => { d = await dossier({ tech: T1, plaque: 'PH-123-AA' }) })
  it('le serveur impose plaque, numéro, heure d\'enregistrement et auteur (le client ne peut pas les falsifier)', async () => {
    const id = await photo(T1, d, 'av_vin', { dt: '2026-01-01T10:00:00Z' })
    await asSuper(db)
    const p = await one<{ plaque: string; numero: string; server_time: string; user_id: string; device_time: string }>(`select plaque, numero, server_time::text, user_id, device_time::text from public.photos where id = $1`, [id])
    expect(p.plaque).toBe('PH-123-AA'); expect(p.numero).toMatch(/^D-\d\d-\d{4}$/); expect(p.user_id).toBe(T1)
    expect(new Date(p.server_time).getFullYear()).toBeGreaterThanOrEqual(2026) // jamais une date forgée
    expect(p.device_time).toContain('2026-01-01') // l'heure de capture d'origine (hors ligne) est conservée
  })
  it('heure de capture dans le futur : refusée', async () => {
    expect(await fails(photo(T1, d, 'av_face', { dt: new Date(Date.now() + 3600_000).toISOString() }))).toMatch(/Heure de capture/)
  })
  it('chemins de fichiers : liés au dossier et à la photo, jamais vers le fichier d\'un autre dossier', async () => {
    const other = await dossier({ tech: T2 })
    expect(await fails(photo(T1, d, 'av_face', { po: `${other}/zzz/original.jpg` }))).toMatch(/Chemin/)
    expect(await fails(photo(T1, d, 'av_face', { pc: `${other}/zzz/calibreur.jpg` }))).toMatch(/Chemin/)
    expect(await fails(photo(T1, d, 'av_face', { pc: `${d}/x/original.jpg` }))).toMatch(/Chemin/)
  })
  it('GPS invalide refusé', async () => { expect(await fails(photo(T1, d, 'av_face', { lat: 999, lng: 2 }))).toMatch(/violates check|photos_gps/i) })
  it('photo sur le dossier d\'un autre technicien : refusée', async () => {
    const other = await dossier({ tech: T2 })
    expect(await fails(photo(T1, other, 'av_vin'))).toMatch(/row-level security/)
  })
  it('immuable : aucun UPDATE (même propriétaire, par déclencheur) ; suppression admin seulement', async () => {
    const id = await photo(T1, d, 'pe_cordon')
    await as(db, T1)
    expect((await db.query(`update public.photos set sha256 = $1 where id = $2 returning id`, ['b'.repeat(64), id])).rows).toHaveLength(0)
    expect((await db.query(`delete from public.photos where id = $1 returning id`, [id])).rows).toHaveLength(0)
    await asSuper(db); expect(await fails(db.query(`update public.photos set sha256 = $1`, ['b'.repeat(64)]))).toMatch(/non modifiables/)
    await as(db, ADMIN); expect((await db.query(`delete from public.photos where id = $1 returning id`, [id])).rows).toHaveLength(1)
  })
  it('quota par dossier', async () => {
    const q = await dossier({ tech: T1 })
    await asSuper(db)
    for (let i = 0; i < 80; i++) { const pid = randomUUID(); await db.query(`insert into public.photos (id, dossier_id, step_key, step_label, plaque, numero, path_original, path_stamped, sha256, device_time, user_id) values ($1::uuid, $2::uuid, 'av_vin', 'v', 'x', 'x', 'o', 's', $3, now(), $4::uuid)`, [pid, q, HEX, T1]) }
    expect(await fails(photo(T1, q, 'av_face'))).toMatch(/Limite atteinte/)
  })
})

describe('checklist', () => {
  let d: string
  it('prépare', async () => { d = await dossier({ tech: T1 }) })
  it('le technicien répond à la checklist', async () => { await item(T1, d, 'p1_commande'); await item(T1, d, 'p3_pose', { note: 'ok' }) })
  it('l\'étape « calibrage » est réservée au calibreur (via set_calibration) : refusée au technicien', async () => {
    expect(await fails(item(T1, d, 'p4_calibrage'))).toMatch(/réservée au calibreur/)
  })
  it('valeurs bornées (taille, longueur) ; heure future ramenée à l\'heure serveur', async () => {
    expect(await fails(item(T1, d, 'p2_housses', { value: { x: 'y'.repeat(5000) } }))).toMatch(/items_limits_chk|violates check/)
    expect(await fails(item(T1, d, 'p2_conditions', { note: 'n'.repeat(3000) }))).toMatch(/items_limits_chk|violates check/)
    await item(T1, d, 'p2_conditions', { at: '2099-01-01T00:00:00Z' })
    await asSuper(db)
    const r = await one<{ f: boolean; s: boolean }>(`select done_at < now() + interval '1 minute' f, synced_at is not null s from public.checklist_items where dossier_id = $1 and step_key = 'p2_conditions'`, [d])
    expect(r).toEqual({ f: true, s: true })
  })
  it('un technicien ne réécrit pas l\'étape validée par un autre utilisateur', async () => {
    await item(ADMIN, d, 'p1_garantie'); await as(db, T1)
    expect((await db.query(`update public.checklist_items set done = false, done_by = $2 where dossier_id = $1 and step_key = 'p1_garantie' returning id`, [d, T1])).rows).toHaveLength(0)
  })
  it('aucune suppression ; pas d\'étape sur le dossier d\'un autre', async () => {
    await as(db, T1); expect((await db.query(`delete from public.checklist_items returning id`)).rows).toHaveLength(0)
    const other = await dossier({ tech: T2 }); expect(await fails(item(T1, other, 'p1_commande'))).toMatch(/row-level security/)
  })
})

describe('documents', () => {
  let d: string
  it('prépare', async () => { d = await dossier({ tech: T1 }) })
  it('l\'interne joint des documents (avec source) ; le technicien ne peut plus en déposer ni en lire', async () => {
    await doc(ADMIN, d, 'cession', { signed: true, signer: 'Client', signedAt: new Date().toISOString() }); await doc(OPER, d, 'echange')
    expect(await fails(doc(T1, d, 'echange'))).toMatch(/row-level security/)
    expect(await fails(doc(T1, d, 'cession', { signed: true, signer: 'Client', signedAt: new Date().toISOString() }))).toMatch(/row-level security/)
    await as(db, T1); expect(await count(`public.dossier_documents`)).toBe(0)
    await as(db, OPER); expect(await count(`public.dossier_documents where dossier_id = '${d}'`)).toBe(2)
  })
  it('chemin d\'un autre dossier ou « .. » : refusé', async () => {
    const other = await dossier({ tech: T2 })
    expect(await fails(doc(OPER, d, 'echange', { path: `${other}/secret/cession.pdf` }))).toMatch(/Chemin/)
    expect(await fails(doc(OPER, d, 'echange', { path: `${d}/../${other}/x.pdf` }))).toMatch(/Chemin/)
  })
  it('un technicien ne peut pas fabriquer un rapport de calibrage, un numéro de facture ou une signature incomplète', async () => {
    expect(await fails(doc(T1, d, 'rapport_calibrage'))).toMatch(/row-level security/)
    expect(await fails(doc(OPER, d, 'rapport_calibrage'))).toMatch(/row-level security/) // rapport de calibrage : calibreur ou super administrateur
    expect(await fails(doc(OPER, d, 'echange', { numero: 'F-2026-0001' }))).toMatch(/row-level security/) // seul le serveur numérote
    expect(await fails(doc(T1, d, 'facture'))).toMatch(/row-level security/)
    expect(await fails(doc(OPER, d, 'cession', { signed: true, signer: 'X', signedAt: new Date().toISOString(), sha256: null }))).toMatch(/Signature incomplète/)
    expect(await fails(doc(OPER, d, 'cession', { signed: true, signer: 'X', signedAt: new Date(Date.now() + 3600_000).toISOString() }))).toMatch(/Heure de signature/)
    expect(await fails(doc(OPER, d, 'echange', { sha256: 'pas-un-hash' }))).toMatch(/violates check|ddocs_limits/i)
  })
  it('facture : admin seulement, numérotation continue, invisible du technicien, non supprimable', async () => {
    await as(db, T1); expect(await fails(db.query(`select public.issue_invoice($1)`, [d]))).toMatch(/réservée/)
    await as(db, ADMIN)
    const a = (await one<{ r: { numero: string } }>(`select public.issue_invoice($1) r`, [d])).r.numero
    expect((await one<{ r: { numero: string } }>(`select public.issue_invoice($1) r`, [d])).r.numero).toBe(a)
    const d2 = await dossier({ tech: T1 }); await as(db, ADMIN)
    const b = (await one<{ r: { numero: string } }>(`select public.issue_invoice($1) r`, [d2])).r.numero
    const y = new Date().getFullYear(); expect([a, b]).toEqual([`F-${y}-0001`, `F-${y}-0002`])
    await as(db, T1); expect(await count(`public.dossier_documents where kind = 'facture'`)).toBe(0)
    await as(db, ADMIN); await db.query(`delete from public.dossier_documents where kind = 'facture'`)
    expect(await count(`public.dossier_documents where kind = 'facture'`)).toBe(2)
    expect(await fails(db.query(`select public.finalize_invoice(gen_random_uuid(), 'pas-un-hash', 10)`))).toMatch(/invalide/)
  })
  it('un technicien ne supprime aucun document ; l\'admin oui (sauf facture)', async () => {
    const id = await doc(ADMIN, d, 'echange'); await as(db, T1)
    expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [id])).rows).toHaveLength(0)
    await as(db, ADMIN); expect((await db.query(`delete from public.dossier_documents where id = $1 returning id`, [id])).rows).toHaveLength(1)
  })
})

describe('calibreur', () => {
  let d: string, dOther: string, dNotSent: string
  it('prépare : dossier avec caméra, photos, documents', async () => {
    d = await dossier({ tech: T1, cal: cal1Contact, camera: true, plaque: 'CA-111-LL' })
    dOther = await dossier({ tech: T2, cal: cal2Contact, camera: true })
    dNotSent = await dossier({ tech: T1, cal: cal1Contact, camera: true })
    for (const k of ['av_vin', 'av_camera', 'pe_etiquette', 'ap_pose', 'av_dommage_large', 'av_carrosserie', 'doc_carte_grise', 'pe_cordon']) await photo(T1, d, k)
    await photo(T2, dOther, 'av_vin'); await photo(T1, dNotSent, 'av_vin')
    await doc(ADMIN, d, 'cession', { signed: true, signer: 'Client', signedAt: new Date().toISOString() })
    await asSuper(db)
    await db.query(`update public.dossiers set sent_to_calibreur_at = now() where id in ($1, $2)`, [d, dOther])
  })
  it('il ne lit AUCUNE table : dossiers, photos, documents, audit, exports, checklist, contacts, réglages, modèles', async () => {
    await as(db, CAL)
    for (const t of ['public.dossiers', 'public.dossiers_tech', 'public.photos', 'public.dossier_documents', 'public.audit_log', 'public.dossier_exports', 'public.checklist_items', 'public.contacts', 'public.app_settings', 'public.checklist_templates', 'public.documents'])
      expect(await count(t), t).toBe(0)
    expect(await count('public.profiles')).toBe(1) // son propre profil seulement
  })
  it('calibreur_dossiers : le véhicule uniquement ; ni client, ni assurance, ni montants, ni dates internes, ni numéro', async () => {
    await as(db, CAL)
    const r = (await one<{ r: Record<string, unknown>[] }>(`select public.calibreur_dossiers() r`)).r
    expect(r).toHaveLength(1) // pas le dossier non envoyé, pas celui d'un autre calibreur
    expect(Object.keys(r[0]).sort()).toEqual(['annee', 'calibration_at', 'calibration_conforme', 'calibration_note', 'calibration_status', 'equipements', 'finition', 'id', 'marque', 'modele', 'plaque', 'rapport_recu', 'ref_pare_brise', 'sent_to_calibreur_at', 'vin'].sort())
    const txt = JSON.stringify(r)
    for (const secret of ['Client Secret', 'AXA', 'SECRET', '1 rue', '0600000000', 'secret@client.fr']) expect(txt, secret).not.toContain(secret)
  })
  it('photos : seulement la variante sans GPS, et seulement les 4 types utiles (jamais avis d’impôt, dommage, carrosserie, cordon)', async () => {
    await as(db, CAL)
    const ph = (await one<{ r: { step_label: string; path: string }[] }>(`select public.calibreur_photos($1) r`, [d])).r
    expect(ph.map((x) => x.step_label).sort()).toEqual(['ap_pose', 'av_camera', 'av_vin', 'pe_etiquette'])
    for (const p of ph) { expect(Object.keys(p).sort()).toEqual(['id', 'path', 'step_key', 'step_label']); expect(p.path).toMatch(/\/calibreur\.jpg$/) }
    expect((await one<{ r: unknown[] }>(`select public.calibreur_photos($1) r`, [dOther])).r).toHaveLength(0)
    expect((await one<{ r: unknown[] }>(`select public.calibreur_photos($1) r`, [dNotSent])).r).toHaveLength(0)
  })
  it('stockage : il lit les variantes « calibreur » de son dossier, jamais les originaux, « stamped » (GPS), cession ni autre dossier', async () => {
    await asSuper(db)
    const rows = (await db.query<{ id: string; step_key: string; path_original: string; path_stamped: string; path_calibreur: string }>(`select id, step_key, path_original, path_stamped, path_calibreur from public.photos where dossier_id in ($1, $2)`, [d, dOther])).rows
    for (const r of rows) await db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1), ('photos', $2), ('photos', $3)`, [r.path_original, r.path_stamped, r.path_calibreur])
    await db.query(`insert into storage.objects (bucket_id, name) select 'dossier-docs', path from public.dossier_documents where dossier_id = $1`, [d])
    await as(db, CAL)
    const names = (await db.query<{ name: string }>(`select name from storage.objects where bucket_id = 'photos'`)).rows.map((r) => r.name)
    expect(names.length).toBe(4)
    for (const n of names) { expect(n).toMatch(/\/calibreur\.jpg$/); expect(n.startsWith(d + '/')).toBe(true) }
    expect(await count(`storage.objects where bucket_id = 'dossier-docs'`)).toBe(0)
  })
  it('il ne peut pas se donner accès à un fichier en forgeant une ligne (chemin d\'un autre dossier ou d\'une cession)', async () => {
    expect(await fails(doc(CAL, d, 'rapport_calibrage', { path: `${dOther}/zzz/facture.pdf` }))).toMatch(/Chemin/)
    expect(await fails(doc(CAL, d, 'cession', { signed: false }))).toMatch(/row-level security/)
    expect(await fails(doc(CAL, d, 'rapport_calibrage', { numero: 'F-2026-9999' }))).toMatch(/row-level security/)
    expect(await fails(doc(CAL, dOther, 'rapport_calibrage'))).toMatch(/row-level security/)
    expect(await fails(doc(CAL, dNotSent, 'rapport_calibrage'))).toMatch(/row-level security/)
  })
  it('il dépose un rapport sur son dossier et peut le relire (par fonction) ; pas un autre type de document', async () => {
    const id = await doc(CAL, d, 'rapport_calibrage')
    await asSuper(db); await db.query(`insert into storage.objects (bucket_id, name) values ('dossier-docs', $1)`, [`${d}/${id}.pdf`])
    await as(db, CAL)
    expect((await one<{ r: unknown[] }>(`select public.calibreur_rapports($1) r`, [d])).r).toHaveLength(1)
    expect(await count(`storage.objects where bucket_id = 'dossier-docs'`)).toBe(1)
    expect(await fails(doc(CAL, d, 'accord'))).toMatch(/row-level security/)
  })
  it('« calibré / non calibré » : motif obligatoire, bornes, tracé à chaque réponse, visible de l\'admin', async () => {
    await as(db, CAL)
    expect(await fails(db.query(`select public.set_calibration($1, 'non_calibre')`, [d]))).toMatch(/motif/)
    expect(await fails(db.query(`select public.set_calibration($1, 'peut-etre')`, [d]))).toMatch(/invalide/)
    expect(await fails(db.query(`select public.set_calibration($1, 'non_calibre', $2)`, [d, 'x'.repeat(1001)]))).toMatch(/trop long/)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre', null, 999, 0, 1)`, [d]))).toMatch(/position invalide/)
    await db.query(`select public.set_calibration($1, 'non_calibre', 'Cible introuvable', 48.8, 2.3, 6)`, [d])
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [d]))).toMatch(/Trop rapide/)
    await asSuper(db); await db.query(`update public.dossiers set calibration_at = now() - interval '1 minute' where id = $1`, [d])
    await as(db, CAL)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre', null, 48.8, 2.3, 6)`, [d]))).toMatch(/préconisations du constructeur/)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre', null, 48.8, 2.3, 6, true)`, [d]))).toMatch(/rapport de calibrage obligatoire/)
    await photo(CAL, d, 'cal_rapport'); await as(db, CAL)
    await db.query(`select public.set_calibration($1, 'calibre', null, 48.8, 2.3, 6, true)`, [d])
    await as(db, ADMIN)
    expect((await one<{ c: boolean }>(`select calibration_conforme c from public.dossiers where id = $1`, [d])).c).toBe(true)
    expect((await one<{ s: string }>(`select calibration_status s from public.dossiers where id = $1`, [d])).s).toBe('calibre')
    const acts = (await db.query<{ action: string; lat: number; details: { resultat: string } }>(`select action, lat, details from public.audit_log where dossier_id = $1 and action = 'calibrage' order by id`, [d])).rows
    const res = acts.map((a) => a.details.resultat) // (la ligne du milieu vient de l'artifice de test sur calibration_at : toute modification est tracée)
    expect(res[0]).toBe('non_calibre'); expect(res[res.length - 1]).toBe('calibre'); expect(acts[0].lat).toBe(48.8)
    expect((await one<{ d: { conforme_constructeur: boolean } }>(`select details d from public.audit_log where dossier_id = $1 and action = 'calibrage' order by id desc limit 1`, [d])).d.conforme_constructeur).toBe(true)
  })
  it('refusé : dossier d\'un autre, non envoyé, sans calibrage prévu, dossier clos', async () => {
    await as(db, CAL)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [dOther]))).toMatch(/accès refusé/)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [dNotSent]))).toMatch(/accès refusé/)
    const noCam = await dossier({ tech: T1, cal: cal1Contact, camera: false }); const closed = await dossier({ tech: T1, cal: cal1Contact, camera: true, statut: 'Clos' })
    await asSuper(db); await db.query(`update public.dossiers set sent_to_calibreur_at = now() where id in ($1, $2)`, [noCam, closed])
    await as(db, CAL)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [noCam]))).toMatch(/Aucun calibrage prévu/)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [closed]))).toMatch(/clôturé/)
  })
  it('il ne peut rien modifier, ni son profil (rôle, contact lié), ni créer de dossier', async () => {
    await as(db, CAL)
    expect((await db.query(`update public.dossiers set calibration_status = 'non_calibre' where id = $1 returning id`, [d])).rows).toHaveLength(0)
    expect((await db.query(`update public.profiles set contact_id = $2, role = 'admin', active = true where id = $1 returning id`, [CAL, cal2Contact])).rows).toHaveLength(0)
    expect(await fails(db.query(`insert into public.dossiers (plaque) values ('ZZ-000-ZZ')`))).toMatch(/accès refusé|row-level security/)
    expect(await fails(db.query(`select nextval('public.dossier_num_seq')`))).toMatch(/permission denied/)
  })
  it('un autre calibreur n\'accède à rien de ce dossier ; un calibreur désactivé : plus rien', async () => {
    await as(db, CAL2)
    expect((await one<{ r: unknown[] }>(`select public.calibreur_photos($1) r`, [d])).r).toHaveLength(0)
    expect(await fails(db.query(`select public.set_calibration($1, 'calibre')`, [d]))).toMatch(/accès refusé/)
    await asSuper(db); await db.query(`update public.profiles set active = false where id = $1`, [CAL])
    await as(db, CAL); expect((await one<{ r: unknown[] }>(`select public.calibreur_dossiers() r`)).r).toHaveLength(0)
    await asSuper(db); await db.query(`update public.profiles set active = true where id = $1`, [CAL])
  })
})

describe('calibreur : ses photos (avant / pendant / après / rapport)', () => {
  let d: string, other: string
  it('prépare', async () => {
    d = await dossier({ tech: T1, cal: cal1Contact, camera: true }); other = await dossier({ tech: T2, cal: cal2Contact, camera: true })
    await asSuper(db); await db.query(`update public.dossiers set sent_to_calibreur_at = now() where id in ($1, $2)`, [d, other])
  })
  it('il prend ses 4 photos sur SON dossier envoyé ; le serveur impose plaque, heure et chemins comme pour le technicien', async () => {
    for (const k of ['cal_avant', 'cal_pendant', 'cal_apres', 'cal_rapport']) await photo(CAL, d, k)
    await asSuper(db)
    expect(await count(`public.photos where dossier_id = '${d}' and user_id = '${CAL}' and plaque = 'AA-111-AA'`)).toBe(4)
    expect(await fails(photo(CAL, d, 'cal_avant', { po: `${other}/x/original.jpg` }))).toMatch(/Chemin/)
    expect(await fails(photo(CAL, d, 'cal_avant', { dt: new Date(Date.now() + 3600_000).toISOString() }))).toMatch(/Heure de capture/)
  })
  it('il ne peut pas prendre d\'autre type de photo, ni sur le dossier d\'un autre calibreur, ni sur un dossier non envoyé', async () => {
    expect(await fails(photo(CAL, d, 'av_vin'))).toMatch(/row-level security/)
    expect(await fails(photo(CAL, other, 'cal_avant'))).toMatch(/row-level security/)
    const ns = await dossier({ tech: T1, cal: cal1Contact, camera: true })
    expect(await fails(photo(CAL, ns, 'cal_avant'))).toMatch(/row-level security/)
  })
  it('le technicien ne prend pas de photos « calibreur » ; l\'admin et le technicien VOIENT celles du calibreur', async () => {
    expect(await fails(photo(T1, d, 'cal_avant'))).toMatch(/row-level security/)
    await as(db, T1); expect(await count(`public.photos where dossier_id = '${d}' and step_key like 'cal\\_%'`)).toBe(4)
    await as(db, ADMIN); expect(await count(`public.photos where dossier_id = '${d}' and step_key like 'cal\\_%'`)).toBe(4)
  })
  it('le calibreur retrouve ses photos par la fonction (variante sans GPS) et rien d\'autre du technicien hors liste', async () => {
    await photo(T1, d, 'av_vin'); await photo(T1, d, 'pe_cordon')
    await as(db, CAL)
    const ph = (await one<{ r: { step_key: string }[] }>(`select public.calibreur_photos($1) r`, [d])).r.map((x) => x.step_key).sort()
    expect(ph).toEqual(['av_vin', 'cal_apres', 'cal_avant', 'cal_pendant', 'cal_rapport'])
  })
  it('stockage : il peut déposer le fichier de SA photo, pas dans le dossier d\'un autre', async () => {
    await as(db, CAL)
    const put = (name: string) => db.query(`insert into storage.objects (bucket_id, name) values ('photos', $1)`, [name])
    await put(`${d}/${randomUUID()}/original.jpg`)
    expect(await fails(put(`${other}/${randomUUID()}/original.jpg`))).toMatch(/row-level security/)
  })
})

describe('journal d\'audit', () => {
  let d: string
  it('prépare', async () => { await asSuper(db); await db.exec('truncate public.audit_log').catch(() => {}); d = await dossier({ tech: T1 }) })
  it('création, statut, modification (champs seulement, jamais les valeurs), avec GPS ; plus de nom de signataire ni de fichier', async () => {
    await as(db, ADMIN)
    await db.query(`update public.dossiers set client_nom = 'Dupont Confidentiel', geo_lat = 48.85, geo_lng = 2.35, geo_acc = 7 where id = $1`, [d])
    await db.query(`select public.advance_status($1, 'Planifié', 48.1, 2.1)`, [d])
    await doc(ADMIN, d, 'cession', { signed: true, signer: 'Jean Signataire', signedAt: new Date().toISOString() })
    await as(db, ADMIN)
    const rows = (await db.query<{ action: string; details: unknown; lat: number | null }>(`select action, details, lat from public.audit_log where dossier_id = $1 order by id`, [d])).rows
    const txt = JSON.stringify(rows)
    expect(txt).not.toContain('Dupont Confidentiel'); expect(txt).not.toContain('Jean Signataire')
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(['creation', 'modification', 'statut', 'signature']))
    expect(rows.find((r) => r.action === 'modification')?.lat).toBe(48.85)
  })
  it('seul l\'admin le lit ; il est impossible de le modifier, supprimer, vider ou d\'y écrire (par quiconque)', async () => {
    await as(db, T1); expect(await count('public.audit_log')).toBe(0)
    for (const uid of [T1, ADMIN, CAL]) {
      await as(db, uid)
      expect(await fails(db.query(`update public.audit_log set action = 'x'`))).toMatch(/permission denied/)
      expect(await fails(db.query(`delete from public.audit_log`))).toMatch(/permission denied/)
      expect(await fails(db.query(`truncate public.audit_log`))).toMatch(/permission denied/)
      expect(await fails(db.query(`insert into public.audit_log (action) values ('faux')`))).toMatch(/permission denied|row-level security/)
    }
    await asSuper(db)
    expect(await fails(db.query(`update public.audit_log set action = 'x'`))).toMatch(/lecture seule/)
    expect(await fails(db.query(`delete from public.audit_log`))).toMatch(/lecture seule/)
    expect(await fails(db.query(`truncate public.audit_log`))).toMatch(/lecture seule/)
  })
  it('les changements de rôle / d\'activation de comptes sont tracés', async () => {
    await as(db, ADMIN)
    await db.query(`update public.profiles set active = false where id = $1`, [T2]); await db.query(`update public.profiles set active = true where id = $1`, [T2])
    const r = (await db.query<{ details: { champs: string[]; cible: string } }>(`select details from public.audit_log where action = 'profil' order by id desc limit 2`)).rows
    expect(r).toHaveLength(2); expect(r[0].details.cible).toBe(T2); expect(r[0].details.champs).toEqual(['active'])
  })
  it('suppression de dossier (RGPD) : l\'évènement survit, puis l\'admin anonymise (position et détails effacés)', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.purge_audit($1)`, [d]))).toMatch(/existe encore/)
    await db.query(`delete from public.dossiers where id = $1`, [d])
    expect((await db.query<{ action: string }>(`select action from public.audit_log where dossier_id = $1`, [d])).rows.map((r) => r.action)).toContain('dossier_supprime')
    const n = (await one<{ n: number }>(`select public.purge_audit($1) n`, [d])).n
    expect(n).toBeGreaterThan(3)
    const rows = (await db.query<{ details: unknown; lat: number | null; user_id: string | null }>(`select details, lat, user_id from public.audit_log where dossier_id = $1`, [d])).rows
    for (const r of rows) { expect(r.lat).toBeNull(); expect(r.user_id).toBeNull(); expect(JSON.stringify(r.details)).toContain('anonymise') }
    await as(db, T1); expect(await fails(db.query(`select public.purge_audit($1)`, [d]))).toMatch(/accès refusé/)
  })
})

describe('comptes, double authentification, infrastructure', () => {
  it('un compte créé par inscription est INACTIF : il ne voit rien, ne peut rien faire', async () => {
    await asSuper(db); await db.exec('drop trigger zz_test_activate on auth.users')
    const U = '00000000-0000-0000-0000-0000000000e1'
    await db.query(`insert into auth.users (id, email) values ($1, 'inconnu@x.fr')`, [U])
    expect(await one<{ active: boolean; role: string }>(`select active, role from public.profiles where id = $1`, [U])).toEqual({ active: false, role: 'technicien' })
    await as(db, U)
    expect(await count('public.dossiers_tech')).toBe(0); expect(await count('public.app_settings')).toBe(0); expect(await count('public.checklist_templates')).toBe(0); expect(await count('public.profiles')).toBe(1)
    expect(await fails(db.query(`insert into public.dossiers (plaque, technicien_id) values ('ZZ-000-ZZ', $1)`, [U]))).toMatch(/accès refusé|row-level security/)
    expect(await fails(db.query(`select public.advance_status(gen_random_uuid(), 'Posé')`))).toMatch(/accès refusé/)
    await asSuper(db); await db.exec(`create trigger zz_test_activate after insert on auth.users for each row execute function public.zz_test_activate()`)
  })
  it('personne ne s\'auto-promeut ni ne s\'auto-active ; le dernier admin est protégé', async () => {
    await as(db, T1)
    expect((await db.query(`update public.profiles set role = 'admin', active = true where id = $1 returning id`, [T1])).rows).toHaveLength(0)
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.profiles set role = 'technicien' where id = $1`, [ADMIN]))).toMatch(/dernier administrateur/)
  })
  it('un technicien voit l\'équipe (noms, rôles) ; un calibreur ne voit que lui-même', async () => {
    await as(db, T1); expect(await count('public.profiles')).toBeGreaterThan(3)
    await as(db, CAL); expect(await count('public.profiles')).toBe(1)
  })
  it('exports : l\'admin seul les crée et les voit ; le mode « calibreur » aussi', async () => {
    const d = await dossier({ tech: T1 })
    await as(db, T1)
    expect(await fails(db.query(`insert into public.dossier_exports (dossier_id, path, filename, kind) values ($1, 'p', 'f.zip', 'assureur')`, [d]))).toMatch(/row-level security/)
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_exports (dossier_id, path, filename, kind) values ($1, 'p', 'f.zip', 'calibreur')`, [d])
    expect(await fails(db.query(`insert into public.dossier_exports (dossier_id, path, filename, sha256) values ($1, 'p', 'f.zip', 'pas-un-hash')`, [d]))).toMatch(/violates check|exports_limits/)
    await as(db, T1); expect(await count('public.dossier_exports')).toBe(0)
  })
  it('double authentification : un admin qui a un 2e facteur n\'est admin qu\'en session aal2', async () => {
    await asSuper(db); await db.query(`insert into auth.mfa_factors (user_id, status) values ($1, 'verified')`, [ADMIN])
    await as(db, ADMIN, 'aal1'); expect((await one<{ a: boolean }>(`select public.is_admin() a`)).a).toBe(false); expect(await count('public.dossiers')).toBe(0)
    await as(db, ADMIN, 'aal2'); expect((await one<{ a: boolean }>(`select public.is_admin() a`)).a).toBe(true); expect(await count('public.dossiers')).toBeGreaterThan(0)
    await asSuper(db); await db.query(`delete from auth.mfa_factors where user_id = $1`, [ADMIN])
    await as(db, ADMIN, 'aal1'); expect((await one<{ a: boolean }>(`select public.is_admin() a`)).a).toBe(true)
  })
  it('l\'utilisateur non connecté (anon) n\'a AUCUN droit sur les tables, les vues ni les fonctions', async () => {
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and grantee = 'anon'`)).n).toBe(0)
    const f = await db.query<{ proname: string }>(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and has_function_privilege('anon', p.oid, 'execute') and p.proname not like 'zz\\_%'`)
    expect(f.rows.map((r) => r.proname)).toEqual([])
    await as(db, null)
    for (const t of ['public.dossiers', 'public.dossiers_tech', 'public.photos', 'public.profiles', 'public.audit_log', 'public.app_settings']) expect(await fails(db.query(`select count(*) from ${t}`)), t).toMatch(/permission denied/)
  })
  it('pas de TRUNCATE / TRIGGER / REFERENCES pour les utilisateurs ; toutes les tables ont la sécurité par ligne ; les fonctions SECURITY DEFINER figent leur search_path', async () => {
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from information_schema.role_table_grants where table_schema = 'public' and grantee in ('anon', 'authenticated') and privilege_type in ('TRUNCATE', 'TRIGGER', 'REFERENCES')`)).n).toBe(0)
    await as(db, T1); expect(await fails(db.query(`truncate public.photos`))).toMatch(/permission denied/)
    await asSuper(db)
    expect((await db.query(`select tablename from pg_tables where schemaname = 'public' and not rowsecurity`)).rows).toEqual([])
    expect((await db.query(`select p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.prosecdef and (p.proconfig is null or not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%'))`)).rows).toEqual([])
  })
  it('stockage : buckets privés, taille et types limités (ni HTML ni SVG)', async () => {
    await asSuper(db)
    const b = (await db.query<{ id: string; public: boolean; file_size_limit: number; allowed_mime_types: string[] }>(`select id, public, file_size_limit, allowed_mime_types from storage.buckets order by id`)).rows
    expect(b.map((x) => x.id)).toEqual(['documents', 'dossier-docs', 'exports', 'photos'])
    for (const x of b) { expect(x.public).toBe(false); expect(x.file_size_limit).toBeGreaterThan(0); expect(x.allowed_mime_types).not.toContain('text/html'); expect(x.allowed_mime_types).not.toContain('image/svg+xml') }
    expect(b.find((x) => x.id === 'photos')?.allowed_mime_types).toEqual(['image/jpeg'])
  })
  it('stockage : noms de fichiers stricts (pas de fichier parasite, pas de « .. », pas dans le dossier d\'un autre)', async () => {
    const d = await dossier({ tech: T1 }); const other = await dossier({ tech: T2 })
    await as(db, T1)
    const put = (bucket: string, name: string) => db.query(`insert into storage.objects (bucket_id, name) values ($1, $2)`, [bucket, name])
    await put('photos', `${d}/${randomUUID()}/original.jpg`)
    expect(await fails(put('photos', `${d}/anything.jpg`))).toMatch(/row-level security/)
    expect(await fails(put('photos', `${d}/../${other}/x/original.jpg`))).toMatch(/row-level security/)
    expect(await fails(put('photos', `${other}/${randomUUID()}/original.jpg`))).toMatch(/row-level security/)
    expect(await fails(put('exports', `${d}/${randomUUID()}.zip`))).toMatch(/row-level security/)
    expect(await fails(put('dossier-docs', `${d}/${randomUUID()}.pdf`))).toMatch(/row-level security/) // le technicien ne dépose plus de document
    await as(db, OPER)
    await put('dossier-docs', `${d}/${randomUUID()}.pdf`)
    expect(await fails(put('dossier-docs', `${d}/evil.html`))).toMatch(/row-level security/)
  })
  it('les numéros de dossier ne sont pas devinables ni gaspillables par les utilisateurs', async () => {
    await as(db, T1); expect(await fails(db.query(`select public.next_dossier_numero()`))).toMatch(/accès refusé/)
    expect(await fails(db.query(`select nextval('public.dossier_num_seq')`))).toMatch(/permission denied/)
  })
})
