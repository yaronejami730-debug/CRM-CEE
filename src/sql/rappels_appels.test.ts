import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étapes 84 à 86 : contacts Ringover, date de déclaration du portail, rappels, appels dans la messagerie, relances « bureau ».
const ADMIN = '00000000-0000-0000-0000-0000000086a1', TECH = '00000000-0000-0000-0000-0000000086b1'
const dir = `${process.cwd()}/supabase`
const sql = (f: string) => readFileSync(`${dir}/${f}`, 'utf8')
// toutes les migrations numérotées après le socle du harnais, dans l'ordre
const LATER = readdirSync(dir).filter((f) => /^\d{2}_.*\.sql$/.test(f) && Number(f.slice(0, 2)) >= 31).sort()
let db: PGlite, dossier = ''
const rows = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows
const echecs: string[] = []

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { echecs.push(`${f}: ${(e as Error).message}`) } }
  for (const f of ['84_ringover.sql', '85_date_declaration_portail.sql', '86_rappels_appels_messagerie.sql']) await db.exec(sql(f))   // rejouables
  for (const [id, mail, role] of [[ADMIN, 'a@x.fr', 'admin'], [TECH, 't@x.fr', 'technicien']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, role_key = $2, nom = $3 where id = $1`, [id, role, `Nom ${role}`])
  }
  dossier = (await rows<{ id: string }>(`insert into public.dossiers (plaque, client_prenom, client_nom, client_telephone, client_email, date_sinistre) values ('AA-186-AA', 'Léa', 'Durand', '06 12 34 56 78', 'lea@x.fr', current_date - 1) returning id`))[0]!.id
}, 120_000)

describe('84-86', () => {
  it('les migrations 84 à 87 passent', () => {
    expect(echecs.filter((e) => /^(8[4-9]|9[0-2])_/.test(e))).toEqual([])
  })
  it('87 : contacts du carnet (techniciens, partenaires) à envoyer chez Ringover, une seule fois', async () => {
    await asSuper(db)
    const c = (await rows<{ id: string }>(`insert into public.contacts (nom, prenom, type, entreprise, telephone) values ('Tech', 'Paul', 'Technicien', 'PB Services', '07 11 22 33 44') returning id`))[0]!.id
    const a = await rows<{ source: string; societe: string }>(`select source, societe from public.ringover_crm_a_synchroniser(50) where id = $1`, [c])
    expect(a).toEqual([{ source: 'contact', societe: 'Technicien · PB Services' }])
    await db.query(`select public.ringover_crm_noter('contact', $1, 42, '07 11 22 33 44')`, [c])
    expect(await rows(`select 1 from public.ringover_crm_a_synchroniser(50) where id = $1`, [c])).toHaveLength(0)
  })
  it('85 : le portail enregistre la date de déclaration, jamais avant le sinistre', async () => {
    await asSuper(db)
    await db.query(`select public.portal_save_form($1, '{"date_declaration": "2020-01-01"}'::jsonb)`, [dossier]).then(() => { throw new Error('accepté') }, (e: Error) => expect(e.message).toMatch(/Vérifiez|précéder/))
    await db.query(`select public.portal_save_form($1, jsonb_build_object('date_declaration', current_date::text))`, [dossier])
    expect((await rows<{ s: { form: { date_declaration: string } } }>(`select public.portal_state($1) as s`, [dossier]))[0]!.s.form.date_declaration).toBeTruthy()
  })
  it('86 : appel Ringover → message (une fois), puis enregistrement ajouté', async () => {
    await asSuper(db)
    expect((await rows<{ n: string; d: string }>(`select numero as n, dossier_id as d from public.ringover_dossiers_par_numeros(array['33612345678'])`))).toEqual([{ n: '33612345678', d: dossier }])
    expect((await rows<{ r: boolean }>(`select public.ringover_appel_message($1, 'ringover:1', now() - interval '5 minutes', 'Appel reçu', null) as r`, [dossier]))[0]!.r).toBe(true)
    expect((await rows<{ r: boolean }>(`select public.ringover_appel_message($1, 'ringover:1', now(), 'Appel reçu · Décroché', 'https://cdn.ringover.com/rec.mp3') as r`, [dossier]))[0]!.r).toBe(false)
    const m = await rows<{ author_role: string; author_nom: string; audio: string; body: string }>(`select author_role, author_nom, audio, body from public.dossier_messages where appel_id = 'ringover:1'`)
    expect(m).toEqual([{ author_role: 'appel', author_nom: 'Ringover', audio: 'https://cdn.ringover.com/rec.mp3', body: 'Appel reçu · Décroché' }])
  })
  it('86 : un membre du bureau ne pose ni audio ni appel_id', async () => {
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_messages (dossier_id, body, audio, appel_id) values ($1, 'Salut', 'https://cdn.ringover.com/x', 'ringover:faux')`, [dossier])
    await asSuper(db)
    expect(await rows(`select audio, appel_id from public.dossier_messages where body = 'Salut'`)).toEqual([{ audio: null, appel_id: null }])
  })
  it('86 : rappels dus 15 minutes avant ; lus par le bureau, pas par un technicien', async () => {
    await asSuper(db)
    await db.query(`insert into public.rappels (dossier_id, quand, source) values ($1, now() + interval '10 minutes', 'crm'), ($1, now() + interval '2 hours', 'crm')`, [dossier])
    const dus = await rows<{ client_du: boolean; email: string }>(`select client_du, email from public.rappels_dus()`)
    expect(dus).toEqual([{ client_du: true, email: 'lea@x.fr' }])
    await as(db, ADMIN); expect(await rows(`select 1 from public.rappels`)).toHaveLength(2)
    await as(db, TECH); expect(await rows(`select 1 from public.rappels`)).toHaveLength(0)
  })
  it('86 : alertes « rappel », « photos », « appel » acceptées', async () => {
    await asSuper(db)
    for (const t of ['rappel', 'photos', 'appel']) await db.query(`insert into public.saisie_alertes (dossier_id, type, texte) values ($1, $2, 'x')`, [dossier, t])
  })
  it('90 : chaque changement d’étape ou de statut est gardé, puis pris une seule fois', async () => {
    await asSuper(db)
    await db.query(`update public.dossiers set etape_bureau = 'attente_verif' where id = $1`, [dossier])
    await db.query(`update public.dossiers set etape_bureau = 'attente_verif', client_nom = 'Durand' where id = $1`, [dossier])   // rien ne change
    const pris = await rows<{ quoi: string; avant: string; apres: string }>(`select quoi, avant, apres from public.dossier_changements_prendre(50) where quoi = 'etape'`)
    expect(pris).toEqual([{ quoi: 'etape', avant: 'nouveau', apres: 'attente_verif' }])
    expect(await rows(`select 1 from public.dossier_changements_prendre(50)`)).toHaveLength(0)
    await db.query(`insert into public.saisie_alertes (dossier_id, type, texte) values ($1, 'etape', 'x')`, [dossier])
  })
  it('91 : tout événement du dossier va dans la file (message, photo, rappel…)', async () => {
    await as(db, null); await asSuper(db)   // plus aucun utilisateur connecté (comme la clé de service)
    await db.query(`select public.ringover_appel_message($1, 'ringover:91', now(), 'Appel reçu', null)`, [dossier])
    await db.query(`insert into public.rappels (dossier_id, quand, source, cree_par_nom) values ($1, now() + interval '1 day', 'crm', 'Yanis')`, [dossier])
    await db.query(`update public.dossiers set date_intervention = current_date + 2, heure_intervention = '09:00' where id = $1`, [dossier])
    const q = (await rows<{ quoi: string }>(`select quoi from public.dossier_changements_prendre(50) order by id`)).map((x) => x.quoi)
    expect(q).toEqual(expect.arrayContaining(['appel', 'rappel', 'rdv']))
    const n = (await rows<{ id: string }>(`insert into public.dossiers (plaque) values ('ZZ-191-ZZ') returning id`))[0]!.id
    expect((await rows<{ quoi: string }>(`select quoi from public.dossier_changements where dossier_id = $1`, [n])).map((x) => x.quoi)).toEqual(['creation'])
  })
  it('92 : créneau validé → date et heure de Paris, autres créneaux écartés, statut Planifié ; photos → statut qui avance', async () => {
    await asSuper(db)
    const c = (await rows<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Pose', 'Max', 'Partenaire technicien') returning id`))[0]!.id
    await db.query(`update public.dossiers set tech_contact_id = $2, tech_envoye_at = now() where id = $1`, [dossier, c])
    const [a, b] = await rows<{ id: string }>(`insert into public.tech_creneaux (dossier_id, contact_id, debut) values ($1, $2, '2026-12-02 08:30:00+00'), ($1, $2, '2026-12-03 13:00:00+00') returning id`, [dossier, c])
    const v = (await rows<{ v: { statut: string } }>(`select public.tech_creneau_valider($1) as v`, [a!.id]))[0]!.v
    expect(v.statut).toBe('Planifié')
    expect(await rows(`select date_intervention::text as d, heure_intervention::text as h, statut from public.dossiers where id = $1`, [dossier])).toEqual([{ d: '2026-12-02', h: '09:30:00', statut: 'Planifié' }])
    expect(await rows(`select choisi_at is not null as choisi, annule_at is not null as annule from public.tech_creneaux where id in ($1, $2) order by debut`, [a!.id, b!.id])).toEqual([{ choisi: true, annule: false }, { choisi: false, annule: true }])
    expect((await rows<{ s: string }>(`select public.tech_avancer($1, 'Avant pose') as s`, [dossier]))[0]!.s).toBe('Avant pose')
    expect((await rows<{ s: string }>(`select public.tech_avancer($1, 'Planifié') as s`, [dossier]))[0]!.s).toBe('Avant pose')   // jamais en arrière
    expect((await rows<{ s: string }>(`select public.tech_avancer($1, 'Posé') as s`, [dossier]))[0]!.s).toBe('Posé')
  })
  it('92 : un membre du bureau lit créneaux et photos, jamais les accès des techniciens', async () => {
    await as(db, ADMIN)
    expect((await rows(`select id from public.tech_creneaux`)).length).toBeGreaterThan(0)
    await expect(db.query(`select * from public.tech_acces`)).rejects.toThrow()
    await as(db, null)
  })
})
