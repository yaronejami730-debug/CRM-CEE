import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 47 : tarif du partenaire (fiche, prix figé, facturation), météo (historique, alertes), parkings (statuts, retour terrain du technicien).
const ADMIN = '00000000-0000-0000-0000-0000000047a1'
const OPE = '00000000-0000-0000-0000-0000000047a2'
const T1 = '00000000-0000-0000-0000-0000000047b1'
const T2 = '00000000-0000-0000-0000-0000000047b2'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql',
  '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql', '45_equipe_et_leads.sql', '47_tarifs_meteo_parkings.sql', '47_parkings_donnees.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const rows = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows
const one = async <T>(q: string, params: unknown[] = []) => (await rows<T>(q, params))[0]
const count = async (q: string, params: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int n from ${q}`, params)).n

let partner = '', parking = '', dossier = ''
const newDossier = async (tech = T1) => (await one<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, client_nom, client_prenom, date_intervention, rdv_commune)
  values ('AA-111-AA', $1, now(), 'Durand', 'Paul', current_date, 'Meaux') returning id`, [tech])).id

beforeAll(async () => {
  db = await freshDb()
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('47_tarifs_meteo_parkings.sql'))   // rejouable
  await asSuper(db)
  for (const [id, mail, role] of [[ADMIN, 'a@x.fr', 'admin'], [OPE, 'o@x.fr', 'operateur'], [T1, 't1@x.fr', 'technicien'], [T2, 't2@x.fr', 'technicien']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, active = true where id = $1`, [id, role])
  }
  partner = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, entreprise, type) values ('Dupont', 'Jean', 'Vitrage 77', 'Partenaire technicien') returning id`)).id
  dossier = await newDossier()
  parking = (await one<{ id: string }>(`select id from public.parkings where statut = 'osm' order by nom limit 1`)).id
})

describe('données et réglages par défaut', () => {
  it('les 490 parkings de départ, avec leurs statuts ; rejouer ne double rien', async () => {
    await asSuper(db)
    expect(await count('public.parkings')).toBe(490)
    const par = Object.fromEntries((await rows<{ statut: string; n: number }>('select statut, count(*)::int n from public.parkings group by statut')).map((r) => [r.statut, r.n]))
    expect(par).toEqual({ confirme: 133, osm: 309, officiel: 25, a_verifier: 23 })
    await db.exec(sql('47_parkings_donnees.sql'))
    expect(await count('public.parkings')).toBe(490)
  })
  it('réglages « tarifs » et « meteo » présents, jamais écrasés par un rejeu', async () => {
    await asSuper(db)
    await db.query(`update public.app_settings set value = '{"seuilProba": 25, "seuilMm": 0.2, "tempMin": 3}'::jsonb where key = 'meteo'`)
    await db.exec(sql('47_tarifs_meteo_parkings.sql'))
    expect((await one<{ value: { seuilProba: number } }>(`select value from public.app_settings where key = 'meteo'`)).value.seuilProba).toBe(25)
    expect((await one<{ value: { gazole: number } }>(`select value from public.app_settings where key = 'tarifs'`)).value.gazole).toBe(1.75)
  })
})

describe('fiche partenaire', () => {
  it('l’opérateur la crée ; le technicien ne la voit pas ; valeurs absurdes refusées', async () => {
    await as(db, OPE)
    await db.query(`insert into public.partenaires_tarif (contact_id, raison_sociale, siret, adresse_depart, depart_lat, depart_lon, prix_min, prix_max) values ($1, 'Vitrage 77', '35600000000048', 'Meaux', 48.96, 2.88, 70, 85)`, [partner])
    expect(await count('public.partenaires_tarif')).toBe(1)
    expect(await fails(db.query(`update public.partenaires_tarif set prix_max = 60 where contact_id = $1`, [partner]))).toMatch(/partenaires_tarif_chk/)
    expect(await fails(db.query(`update public.partenaires_tarif set siret = '123' where contact_id = $1`, [partner]))).toMatch(/partenaires_tarif_chk/)
    expect(await fails(db.query(`update public.partenaires_tarif set interventions_max = 9 where contact_id = $1`, [partner]))).toMatch(/partenaires_tarif_chk/)
    expect(await fails(db.query(`update public.partenaires_tarif set depart_lat = 10 where contact_id = $1`, [partner]))).toMatch(/partenaires_tarif_chk/)
    await db.query(`update public.partenaires_tarif set grille = '{"v":1}'::jsonb, grille_params = '{"min":70}'::jsonb where contact_id = $1`, [partner])
    await as(db, T1)
    expect(await count('public.partenaires_tarif')).toBe(0)
    expect(await fails(db.query(`insert into public.partenaires_tarif (contact_id) values ($1)`, [partner]))).toBeTruthy()
  })
})

describe('prix figé du rendez-vous', () => {
  it('à la validation, la date est posée par le serveur et le partenaire est obligatoire', async () => {
    await as(db, OPE)
    expect(await fails(db.query(`update public.dossiers set prix_partenaire = 78 where id = $1`, [dossier]))).toMatch(/partenaire manquant/)
    await db.query(`update public.dossiers set prix_partenaire = 78, prix_partner_id = $2, prix_fige_at = '2000-01-01', prix_detail = '{"km": 12.5, "litres": 1.1, "essence": 1.93}'::jsonb,
      rdv_lat = 48.96, rdv_lon = 2.88, rdv_code_insee = '77284', rdv_commune = 'Meaux' where id = $1`, [dossier, partner])
    const d = await one<{ prix_fige_at: Date; prix_partenaire: string }>('select prix_fige_at, prix_partenaire from public.dossiers where id = $1', [dossier])
    expect(new Date(d.prix_fige_at).getFullYear()).toBeGreaterThanOrEqual(2026)   // pas la date envoyée par le client
    expect(Number(d.prix_partenaire)).toBe(78)
  })
  it('ensuite, ni l’opérateur ni un rechargement ne le modifient ; le reste du dossier reste modifiable', async () => {
    await as(db, OPE)
    expect(await fails(db.query(`update public.dossiers set prix_partenaire = 80 where id = $1`, [dossier]))).toMatch(/Prix figé/)
    expect(await fails(db.query(`update public.dossiers set prix_partenaire = null where id = $1`, [dossier]))).toMatch(/Prix figé/)
    expect(await fails(db.query(`update public.dossiers set prix_detail = '{}'::jsonb where id = $1`, [dossier]))).toMatch(/Prix figé/)
    await db.query(`update public.dossiers set client_telephone = '0612345678', meteo_verdict = 'pluie' where id = $1`, [dossier])
    expect(Number((await one<{ p: string }>('select prix_partenaire p from public.dossiers where id = $1', [dossier])).p)).toBe(78)
  })
  it('le super administrateur peut le changer ou le dégeler (le détail disparaît avec lui)', async () => {
    await as(db, ADMIN)
    await db.query(`update public.dossiers set prix_partenaire = 80 where id = $1`, [dossier])
    expect(Number((await one<{ p: string }>('select prix_partenaire p from public.dossiers where id = $1', [dossier])).p)).toBe(80)
    await db.query(`update public.dossiers set prix_partenaire = null where id = $1`, [dossier])
    expect(await one('select prix_partenaire, prix_fige_at, prix_detail, prix_partner_id from public.dossiers where id = $1', [dossier])).toEqual({ prix_partenaire: null, prix_fige_at: null, prix_detail: null, prix_partner_id: null })
    await as(db, OPE)   // revalidation
    await db.query(`update public.dossiers set prix_partenaire = 78, prix_partner_id = $2, prix_detail = '{"km": 12.5, "litres": 1.1, "essence": 1.93}'::jsonb where id = $1`, [dossier, partner])
  })
})

describe('facturation du partenaire', () => {
  it('intervention terminée → une ligne « à facturer » avec le prix figé ; réouverture → elle disparaît', async () => {
    await asSuper(db)
    expect(await count('public.partner_billing')).toBe(0)
    await db.query(`update public.dossiers set tech_done_at = now() where id = $1`, [dossier])
    const l = await one<{ prix: string; partner_id: string; commune: string; client_nom: string; statut: string; km: string }>('select prix, partner_id, commune, client_nom, statut, km from public.partner_billing where dossier_id = $1', [dossier])
    expect(l).toMatchObject({ partner_id: partner, commune: 'Meaux', client_nom: 'Paul Durand', statut: 'a_facturer' }); expect(Number(l.prix)).toBe(78); expect(Number(l.km)).toBe(12.5)
    await db.query(`update public.dossiers set tech_done_at = null where id = $1`, [dossier])
    expect(await count('public.partner_billing')).toBe(0)
    await db.query(`update public.dossiers set tech_done_at = now() where id = $1`, [dossier])
    expect(await count('public.partner_billing')).toBe(1)
  })
  it('un dossier sans prix figé ne crée aucune ligne', async () => {
    await asSuper(db)
    const d = await newDossier()
    await db.query(`update public.dossiers set tech_done_at = now() where id = $1`, [d])
    expect(await count('public.partner_billing where dossier_id = $1', [d])).toBe(0)
  })
  it('récapitulatif du mois : réservé à l’interne ; l’équipe change le statut mais jamais le prix', async () => {
    await as(db, OPE)
    const r = await rows<{ partner_id: string; interventions: number; total: string; km: string }>(`select * from public.partner_recap(current_date)`)
    expect(r).toHaveLength(1); expect(r[0]).toMatchObject({ partner_id: partner, interventions: 1 }); expect(Number(r[0]!.total)).toBe(78)
    expect(Number((await rows<{ total: string }>(`select * from public.partner_recap((current_date - interval '2 months')::date)`)).length)).toBe(0)
    await db.query(`update public.partner_billing set statut = 'facture_recue', note = 'Facture n° 12' where dossier_id = $1`, [dossier])
    expect(await fails(db.query(`update public.partner_billing set prix = 1 where dossier_id = $1`, [dossier]))).toBeTruthy()
    expect(await fails(db.query(`delete from public.partner_billing where dossier_id = $1`, [dossier]))).toBeTruthy()
    const d5 = await newDossierAsSuper(); await as(db, OPE)
    expect(await fails(db.query(`insert into public.partner_billing (dossier_id, partner_id, prix) values ($1, $2, 5)`, [d5, partner]))).toBeTruthy()
    await as(db, T1)
    expect(await count('public.partner_billing')).toBe(0)
    expect(await rows(`select * from public.partner_recap(current_date)`)).toHaveLength(0)
  })
})
async function newDossierAsSuper() { await asSuper(db); return newDossier() }

describe('parkings et retour terrain', () => {
  it('l’interne lit et ajoute ; le technicien n’accède pas à la table', async () => {
    await as(db, OPE)
    expect(await count('public.parkings')).toBe(490)
    await db.query(`insert into public.parkings (nom, commune, lat, lon, type, hauteur_cm) values ('Parking test', 'Meaux', 48.96, 2.88, 'Souterrain', 210)`)
    expect(await fails(db.query(`insert into public.parkings (nom, lat, lon, statut) values ('X', 48.9, 2.3, 'inconnu')`))).toMatch(/statut/)
    expect(await fails(db.query(`insert into public.parkings (nom, lat, lon, hauteur_cm) values ('Y', 48.9, 2.3, 20)`))).toMatch(/hauteur_cm/)
    await as(db, T1)
    expect(await count('public.parkings')).toBe(0)
  })
  it('le technicien du dossier voit le parking choisi (nom et position) ; un autre technicien non', async () => {
    await asSuper(db)
    await db.query(`update public.dossiers set rdv_parking_id = $2, rdv_parking_nom = 'Test' where id = $1`, [dossier, parking])
    await as(db, T1)
    const p = (await one<{ p: { id: string; nom: string; retour_fait: boolean } }>(`select public.parking_du_dossier($1) p`, [dossier])).p
    expect(p.id).toBe(parking); expect(p.retour_fait).toBe(false)
    await as(db, T2)
    expect(await fails(db.query(`select public.parking_du_dossier($1)`, [dossier]))).toMatch(/accès refusé/)
    expect(await fails(db.query(`select public.parking_retour($1, true, true)`, [dossier]))).toMatch(/accès refusé/)
  })
  it('deux « oui » → validé sur place', async () => {
    await as(db, T1)
    expect((await one<{ r: string }>(`select public.parking_retour($1, true, true) r`, [dossier])).r).toBe('terrain')
    expect((await one<{ p: { retour_fait: boolean } }>(`select public.parking_du_dossier($1) p`, [dossier])).p.retour_fait).toBe(true)
    await asSuper(db)
    expect(await one(`select statut, verif_source from public.parkings where id = $1`, [parking])).toEqual({ statut: 'terrain', verif_source: 'Retour terrain du technicien' })
    expect(await count(`public.audit_log where action = 'retour_parking' and dossier_id = $1`, [dossier])).toBe(1)
  })
  it('un « non » (parking ou hauteur) → non viable, et un « oui » ultérieur ne le rouvre pas', async () => {
    await as(db, T1)
    expect((await one<{ r: string }>(`select public.parking_retour($1, true, false) r`, [dossier])).r).toBe('ko')   // hauteur insuffisante
    await asSuper(db)
    expect((await one<{ statut: string; remarque: string }>(`select statut, remarque from public.parkings where id = $1`, [parking]))).toMatchObject({ statut: 'ko', remarque: expect.stringMatching(/Hauteur insuffisante/) })
    const d2 = await newDossier(); await db.query(`update public.dossiers set rdv_parking_id = $2 where id = $1`, [d2, parking])
    await as(db, T1)
    expect((await one<{ r: string }>(`select public.parking_retour($1, true, true) r`, [d2])).r).toBe('ko')
    await asSuper(db)
    expect(await count('public.parking_retours where parking_id = $1', [parking])).toBe(2)
  })
  it('réponse incomplète, dossier sans parking, écriture directe : refusés', async () => {
    await as(db, T1)
    expect(await fails(db.query(`select public.parking_retour($1, null, true)`, [dossier]))).toMatch(/deux questions/)
    await asSuper(db)
    const d3 = await newDossier()
    await as(db, T1)
    expect(await fails(db.query(`select public.parking_retour($1, true, true)`, [d3]))).toMatch(/Aucun parking/)
    expect(await fails(db.query(`insert into public.parking_retours (parking_id, dossier_id, viable, hauteur_ok) values ($1, $2, true, true)`, [parking, dossier]))).toBeTruthy()
  })
  it('l’interne remet un parking en service (statut) ; le retour du technicien reste visible de l’interne seulement', async () => {
    await as(db, OPE)
    await db.query(`update public.parkings set statut = 'a_verifier' where id = $1`, [parking])
    expect(await count('public.parking_retours')).toBe(2)
    await as(db, T1)
    expect(await count('public.parking_retours')).toBe(0)
  })
})

describe('historique météo et alertes', () => {
  it('l’interne enregistre une vérification ; une alerte ne s’écrit que côté serveur', async () => {
    await as(db, OPE)
    await db.query(`insert into public.meteo_checks (dossier_id, kind, proba_max, pluie_mm, temp_min, verdict, precedent) values ($1, 'manuel', 70, 1.2, 4, 'pluie', 'favorable')`, [dossier])
    expect(await fails(db.query(`insert into public.meteo_checks (dossier_id, verdict, alerte) values ($1, 'pluie', true)`, [dossier]))).toBeTruthy()
    expect(await fails(db.query(`insert into public.meteo_checks (dossier_id, verdict, kind) values ($1, 'pluie', 'autre')`, [dossier]))).toMatch(/kind/)
    expect(await fails(db.query(`insert into public.meteo_checks (dossier_id, verdict) values ($1, 'neige')`, [dossier]))).toMatch(/verdict/)
  })
  it('l’alerte se acquitte, rien d’autre ne se modifie ; le technicien ne lit pas l’historique', async () => {
    await asSuper(db)
    const id = (await one<{ id: number }>(`insert into public.meteo_checks (dossier_id, kind, verdict, precedent, alerte, details) values ($1, 'j1', 'pluie', 'favorable', true, '{"numero": "X"}'::jsonb) returning id`, [dossier])).id
    await as(db, OPE)
    expect(await count('public.meteo_checks where alerte and acquitte_at is null')).toBe(1)
    expect(await fails(db.query(`update public.meteo_checks set verdict = 'favorable' where id = $1`, [id]))).toBeTruthy()
    await db.query(`update public.meteo_checks set acquitte_at = now() where id = $1`, [id])
    expect(await count('public.meteo_checks where alerte and acquitte_at is null')).toBe(0)
    await as(db, T1)
    expect(await count('public.meteo_checks')).toBe(0)
  })
  it('colonnes de météo et de SMS du lieu bornées', async () => {
    await asSuper(db)
    expect(await fails(db.query(`update public.dossiers set meteo_verdict = 'orage' where id = $1`, [dossier]))).toMatch(/dossiers_rdv_chk/)
    expect(await fails(db.query(`update public.dossiers set rdv_lat = 12 where id = $1`, [dossier]))).toMatch(/dossiers_rdv_chk/)
    expect(await fails(db.query(`update public.dossiers set sms_lieu_texte = $2 where id = $1`, [dossier, 'x'.repeat(701)]))).toMatch(/dossiers_rdv_chk/)
  })
})

describe('planification', () => {
  it('les fonctions de planification ne sont pas appelables par les comptes de l’application', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.schedule_meteo_recheck('https://x.supabase.co/functions/v1/meteo-recheck', '${'s'.repeat(20)}')`))).toMatch(/permission|droit/i)
    expect(await fails(db.query(`select public.unschedule_meteo_recheck()`))).toMatch(/permission|droit/i)
  })
  it('URL et secret contrôlés', async () => {
    await asSuper(db)
    expect(await fails(db.query(`select public.schedule_meteo_recheck('http://evil.example/functions/v1/meteo-recheck', '${'s'.repeat(20)}')`))).toMatch(/invalide/)
    expect(await fails(db.query(`select public.schedule_meteo_recheck('https://x.supabase.co/functions/v1/meteo-recheck', 'court')`))).toMatch(/Secret trop court/)
  })
})

describe('retour arrière', () => {
  it('le down retire tout ce que le up a ajouté, et le up se rejoue ensuite', async () => {
    await asSuper(db)
    await db.exec(sql('down/47_tarifs_meteo_parkings.down.sql'))
    expect(await count(`information_schema.tables where table_schema = 'public' and table_name in ('parkings', 'partenaires_tarif', 'partner_billing', 'meteo_checks', 'parking_retours')`)).toBe(0)
    expect(await count(`information_schema.columns where table_schema = 'public' and table_name = 'dossiers' and column_name in ('rdv_lat', 'prix_partenaire', 'meteo_verdict', 'sms_lieu_texte', 'rdv_parking_id')`)).toBe(0)
    expect(await count(`pg_proc where proname in ('parking_retour', 'partner_recap', 'schedule_meteo_recheck')`)).toBe(0)
    expect(await count(`public.app_settings where key in ('tarifs', 'meteo')`)).toBe(0)
    await db.exec(sql('47_tarifs_meteo_parkings.sql')); await db.exec(sql('47_parkings_donnees.sql'))
    expect(await count('public.parkings')).toBe(490)
  })
})
