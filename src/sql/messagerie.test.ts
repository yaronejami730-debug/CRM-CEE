import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 73 : messagerie interne du dossier (bureau, technicien affecté, calibreur du dossier). Jamais le client, jamais un autre technicien.
const ADMIN = '00000000-0000-0000-0000-0000000073a1', T1 = '00000000-0000-0000-0000-0000000073b1', T2 = '00000000-0000-0000-0000-0000000073b2', CAL = '00000000-0000-0000-0000-0000000073c1'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql',
  '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql', '45_equipe_et_leads.sql', '47_tarifs_meteo_parkings.sql', '48_push.sql', '56_propositions_rdv.sql', '62_push_propositions.sql', '73_messagerie_dossier.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite, dossier = '', autre = ''
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const rows = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('73_messagerie_dossier.sql'))   // rejouable
  for (const [id, mail, role] of [[ADMIN, 'a@x.fr', 'admin'], [T1, 't1@x.fr', 'technicien'], [T2, 't2@x.fr', 'technicien'], [CAL, 'c@x.fr', 'calibreur']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, role_key = $2, nom = $3 where id = $1`, [id, role, `Nom ${role}`])
  }
  const cal = (await rows<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal', 'Ibreur', 'Calibreur') returning id`))[0]!.id
  await db.query(`update public.profiles set contact_id = $1 where id = $2`, [cal, CAL])
  dossier = (await rows<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, calibreur_id, sent_to_calibreur_at, calibrage_requis) values ('AA-173-AA', $1, now(), $2, now(), true) returning id`, [T1, cal]))[0]!.id
  autre = (await rows<{ id: string }>(`insert into public.dossiers (plaque, technicien_id) values ('BB-173-BB', $1) returning id`, [T2]))[0]!.id
})

describe('73 : messagerie du dossier', () => {
  it('le bureau écrit : auteur imposé par la base, texte nettoyé', async () => {
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_messages (dossier_id, body, author_id, author_nom) values ($1, '  Client absent le matin  ', $2, 'Faux nom')`, [dossier, T2])
    const r = await rows<{ author_id: string; author_nom: string; author_role: string; body: string }>(`select author_id, author_nom, author_role, body from public.dossier_messages`)
    expect(r).toEqual([{ author_id: ADMIN, author_nom: 'Nom admin', author_role: 'admin', body: 'Client absent le matin' }])
  })
  it('le technicien affecté et le calibreur lisent et répondent ; un autre technicien ne voit rien', async () => {
    await as(db, T1)
    expect(await rows(`select 1 from public.dossier_messages where dossier_id = $1`, [dossier])).toHaveLength(1)
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'Bien noté')`, [dossier])
    await as(db, CAL)
    expect(await rows(`select 1 from public.dossier_messages where dossier_id = $1`, [dossier])).toHaveLength(2)
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'Calibrage demain')`, [dossier])
    await as(db, T2)
    expect(await rows(`select 1 from public.dossier_messages`)).toHaveLength(0)
    expect(await fails(db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'intrus')`, [dossier]))).toMatch(/row-level security|violates/i)
    expect(await fails(db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'x')`, [autre]))).toBeNull()   // son propre dossier : autorisé
  })
  it('jamais modifié ni supprimé ; message vide refusé', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.dossier_messages set body = 'modifié'`))).toMatch(/permission/i)
    expect(await fails(db.query(`delete from public.dossier_messages`))).toMatch(/permission/i)
    expect(await fails(db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, '   ')`, [dossier]))).toMatch(/check/i)
  })
  it('non lus : par dossier, hors ses propres messages, remis à zéro à la lecture', async () => {
    await as(db, ADMIN)
    expect(await rows(`select dossier_id, n from public.messages_non_lus() where dossier_id = $1`, [dossier])).toEqual([{ dossier_id: dossier, n: 2 }])
    await db.query(`insert into public.dossier_messages_lus (dossier_id, lu_at) values ($1, now() + interval '1 second') on conflict (dossier_id, user_id) do update set lu_at = excluded.lu_at`, [dossier])
    expect(await rows(`select * from public.messages_non_lus() where dossier_id = $1`, [dossier])).toEqual([])
    await as(db, T1)
    expect(await rows(`select * from public.dossier_messages_lus`)).toEqual([])   // ne voit pas les lectures des autres
  })
  it('notification « message » : technicien et calibreur du dossier ; fonction réservée au serveur', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.push_recipients($1, 'message')`, [dossier]))).toMatch(/permission/i)
    await asSuper(db)
    const r = (await rows<{ r: { plaque: string } }>(`select public.push_recipients($1, 'message') r`, [dossier]))[0]!.r
    expect(r.plaque).toBe('AA-173-AA')
  })
  it('purge RGPD : les messages partent avec les données du dossier ; droits de la fonction intacts', async () => {
    await asSuper(db)
    await db.query(`insert into public.audit_log (dossier_id, user_id, action, details, lat, lng) values ($1, $2, 'test', '{"x":1}', 48.8, 2.3)`, [dossier, ADMIN])
    await db.exec(`set role service_role`)
    await db.query(`select public.purge_dossier_rgpd($1)`, [dossier])   // comme la purge automatique (clé de service, aucun administrateur connecté)
    await asSuper(db)
    expect(await rows(`select 1 from public.dossier_messages where dossier_id = $1`, [dossier])).toHaveLength(0)
    expect(await rows(`select plaque, purged_at is not null as purge from public.dossiers where id = $1`, [dossier])).toEqual([{ plaque: null, purge: true }])
    expect(await rows(`select lat, user_id from public.audit_log where dossier_id = $1 and action = 'test'`, [dossier])).toEqual([{ lat: null, user_id: null }])
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.purge_dossier_rgpd($1)`, [autre]))).toMatch(/permission/i)
  })
})

describe('79 : messages du lien de saisie', () => {
  it('seul le serveur écrit au nom du lien ; le bureau le voit en non lu ; personne ne se fait passer pour le lien', async () => {
    await asSuper(db); await db.exec(sql('79_messages_lien_saisie.sql')); await db.exec(sql('79_messages_lien_saisie.sql'))   // rejouable
    const d79 = (await rows<{ id: string }>(`insert into public.dossiers (plaque) values ('CC-179-CC') returning id`))[0]!.id
    await as(db, null)
    expect(await fails(db.query(`select public.saisie_message($1, 'x')`, [d79]))).toMatch(/permission/i)
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.saisie_message($1, 'x')`, [d79]))).toMatch(/permission/i)
    await db.query(`select set_config('app.saisie_message', '1', false)`)
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'je suis le lien ?')`, [d79])
    await db.query(`select set_config('app.saisie_message', '', false)`)
    await asSuper(db); await db.query(`select set_config('request.jwt.claim.sub', '', false)`); await db.exec('set role service_role')
    await db.exec('grant select, insert on public.dossier_messages to service_role').catch(() => undefined)
    await db.query(`select public.saisie_message($1, '  Le client rappelle demain  ')`, [d79])
    await asSuper(db)
    expect(await rows(`select author_id, author_nom, author_role, body from public.dossier_messages where dossier_id = $1 order by id`, [d79])).toEqual([
      { author_id: ADMIN, author_nom: 'Nom admin', author_role: 'admin', body: 'je suis le lien ?' },
      { author_id: null, author_nom: 'Lien de saisie', author_role: 'saisie', body: 'Le client rappelle demain' }])
    await as(db, ADMIN)
    expect(await rows(`select n from public.messages_non_lus() where dossier_id = $1`, [d79])).toEqual([{ n: 1 }])
  })
})

describe('80 : temps réel et notifications du lien de saisie', () => {
  it('diffuse l’identifiant du dossier (dossiers du lien seulement) ; tables fermées aux navigateurs ; rejouable', async () => {
    await asSuper(db)
    await db.exec(`create schema if not exists realtime; create table if not exists public._diffusions (payload jsonb, event text, topic text, private boolean);
      create or replace function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language sql as $$ insert into public._diffusions values (payload, event, topic, private) $$;`)
    await db.exec(sql('80_saisie_temps_reel_push.sql')); await db.exec(sql('80_saisie_temps_reel_push.sql'))
    const canal = (await rows<{ canal: string }>(`select canal from public.saisie_reglage`))[0]!.canal
    expect(canal).toMatch(/^[0-9a-f]{64}$/)
    const viaLien = (await rows<{ id: string }>(`insert into public.dossiers (plaque) values ('DD-180-DD') returning id`))[0]!.id
    await db.query(`insert into public.audit_log (dossier_id, user_id, action) values ($1, null, 'saisie_formulaire')`, [viaLien])
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'Réponse du bureau')`, [viaLien])
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'Dossier hors lien')`, [dossier])
    expect(await fails(db.query(`select * from public.saisie_reglage`))).toMatch(/permission/i)
    expect(await fails(db.query(`select * from public.saisie_push`))).toMatch(/permission/i)
    await asSuper(db)
    expect(await rows(`select payload, event, topic, private from public._diffusions order by 1`)).toHaveLength(2)   // tous les dossiers sont diffusés
    expect(await rows(`select payload, event, topic, private from public._diffusions where payload ->> 'dossier_id' = $1`, [viaLien])).toEqual([{ payload: { dossier_id: viaLien }, event: 'message', topic: `saisie-${canal}`, private: false }])
    // Diffusion en panne : le message part quand même
    await db.exec(`create or replace function realtime.send(payload jsonb, event text, topic text, private boolean) returns void language plpgsql as $$ begin raise exception 'panne'; end $$;`)
    await as(db, ADMIN)
    await db.query(`insert into public.dossier_messages (dossier_id, body) values ($1, 'Encore')`, [viaLien])
  })
})

describe('81 : alertes du lien de saisie', () => {
  it('table fermée aux navigateurs, types contrôlés, e-mail d’alerte validé ; rejouable', async () => {
    await asSuper(db); await db.exec(sql('63_relances_lien.sql')); await db.exec(sql('81_alertes_lien_saisie.sql')); await db.exec(sql('81_alertes_lien_saisie.sql'))
    await db.query(`insert into public.saisie_alertes (dossier_id, type, texte) values ($1, 'piece', 'Avis d’impôt reçue')`, [dossier])
    expect(await fails(db.query(`insert into public.saisie_alertes (dossier_id, type, texte) values ($1, 'autre', 'x')`, [dossier]))).toMatch(/check/i)
    expect(await fails(db.query(`update public.saisie_reglage set alerte_email = 'pas un mail'`))).toMatch(/check/i)
    await db.query(`update public.saisie_reglage set alerte_email = 'moi@exemple.fr'`)
    // état du jour : lien envoyé + pièces manquantes ; réservé au serveur
    const att = (await rows<{ id: string }>(`insert into public.dossiers (plaque, client_prenom, client_nom) values ('EE-181-EE', 'Léa', 'Petit') returning id`))[0]!.id
    await db.query(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind, sent_at) values ($1, repeat('e', 64), now() + interval '30 days', 'portail', now() - interval '3 days')`, [att])
    const etat = await rows<{ dossier_id: string; client: string; jours: number; manquants: string[] }>(`select dossier_id, client, jours, manquants from public.saisie_etat_du_jour() where dossier_id = $1`, [att])
    expect(etat).toHaveLength(1); expect(etat[0]!.client).toBe('Léa Petit'); expect(etat[0]!.jours).toBe(3); expect(etat[0]!.manquants).toContain('carte_grise')
    await as(db, ADMIN)
    expect(await fails(db.query(`select * from public.saisie_alertes`))).toMatch(/permission/i)
    expect(await fails(db.query(`select * from public.saisie_etat_du_jour()`))).toMatch(/permission/i)
  })
})

describe('82-83 : suivi du bureau, deux premières étapes automatiques', () => {
  const SHA = 'a'.repeat(64)
  const etape = async (d: string) => (await rows<{ etape_bureau: string }>(`select etape_bureau from public.dossiers where id = $1`, [d]))[0]!.etape_bureau
  const piece = async (d: string, slot: string) => slot.startsWith('cl_bris')
    ? db.query(`select public.portal_register_photo($1, gen_random_uuid(), $2, $3, 'bureau', null)`, [d, slot, SHA])
    : db.query(`select public.portal_register_doc($1, gen_random_uuid(), $2, $3, 1000, 'image/jpeg', 'aes-256-gcm-v1')`, [d, slot, SHA])
  it('Nouveau → Attente documents (lien envoyé) → Attente vérif (3 pièces) ; la suite reste manuelle ; rejouable', async () => {
    await asSuper(db)
    for (const f of ['70_une_photo_obligatoire.sql', '82_etape_bureau.sql', '83_etape_bureau_auto.sql', '82_etape_bureau.sql', '83_etape_bureau_auto.sql']) await db.exec(sql(f))
    const d = (await rows<{ id: string }>(`insert into public.dossiers (client_prenom, client_nom) values ('Zoé', 'Auto') returning id`))[0]!.id
    expect(await etape(d)).toBe('nouveau')
    expect(await fails(db.query(`update public.dossiers set etape_bureau = 'inventee' where id = $1`, [d]))).toMatch(/check/i)
    // lien créé mais pas encore envoyé : rien ne bouge ; envoyé : Attente documents
    const tok = (await rows<{ id: string }>(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values ($1, repeat('b', 64), now() + interval '30 days', 'portail') returning id`, [d]))[0]!.id
    expect(await etape(d)).toBe('nouveau')
    await db.query(`update public.client_tokens set sent_at = now() where id = $1`, [tok])
    expect(await etape(d)).toBe('attente_documents')
    // deux pièces sur trois : toujours en attente ; la troisième : Attente vérif
    await piece(d, 'cl_carte_grise'); await piece(d, 'cl_memo_assurance')
    expect(await etape(d)).toBe('attente_documents')
    await piece(d, 'cl_bris_1')
    expect(await etape(d)).toBe('attente_verif')
    // étape posée à la main plus loin : une nouvelle pièce ou un renvoi du lien ne la ramène jamais en arrière
    await db.query(`update public.dossiers set etape_bureau = 'acceptation' where id = $1`, [d])
    await piece(d, 'cl_bris_2'); await db.query(`update public.client_tokens set sent_at = now() where id = $1`, [tok])
    expect(await etape(d)).toBe('acceptation')
  })
  it('pièces ajoutées par le bureau sans lien envoyé : Nouveau → Attente vérif directement', async () => {
    await asSuper(db)
    const d = (await rows<{ id: string }>(`insert into public.dossiers (client_prenom, client_nom) values ('Max', 'Direct') returning id`))[0]!.id
    await piece(d, 'cl_carte_grise'); await piece(d, 'cl_memo_assurance'); await piece(d, 'cl_bris_1')
    expect(await etape(d)).toBe('attente_verif')
  })
  it('fonction réservée au serveur', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.etape_bureau_auto($1)`, [dossier]))).toMatch(/permission/i)
  })
})

describe('89 : Nouveau (rien) → Attente documents (une pièce) → Attente vérif (avis d’impôt + attestation)', () => {
  const SHA = 'c'.repeat(64)
  const etape = async (d: string) => (await rows<{ etape_bureau: string }>(`select etape_bureau from public.dossiers where id = $1`, [d]))[0]!.etape_bureau
  const piece = async (d: string, slot: string) => slot.startsWith('cl_bris')
    ? db.query(`select public.portal_register_photo($1, gen_random_uuid(), $2, $3, 'bureau', null)`, [d, slot, SHA])
    : db.query(`select public.portal_register_doc($1, gen_random_uuid(), $2, $3, 1000, 'image/jpeg', 'aes-256-gcm-v1')`, [d, slot, SHA])
  const nouveau = async (nom: string) => (await rows<{ id: string }>(`insert into public.dossiers (client_prenom, client_nom) values ('T', $1) returning id`, [nom]))[0]!.id
  it('règles', async () => {
    await asSuper(db)
    for (const f of ['89_etape_bureau_pieces.sql', '89_etape_bureau_pieces.sql']) await db.exec(sql(f))
    // lien envoyé sans rien reçu : reste Nouveau
    const a = await nouveau('Lien')
    const tok = (await rows<{ id: string }>(`insert into public.client_tokens (dossier_id, token_hash, expires_at, kind) values ($1, repeat('d', 64), now() + interval '30 days', 'portail') returning id`, [a]))[0]!.id
    await db.query(`update public.client_tokens set sent_at = now() where id = $1`, [tok])
    expect(await etape(a)).toBe('nouveau')
    // photos seules : manque doc ; avis d’impôt seule : manque doc ; + attestation : Attente vérif
    await piece(a, 'cl_bris_1'); expect(await etape(a)).toBe('attente_documents')
    await piece(a, 'cl_carte_grise'); expect(await etape(a)).toBe('attente_documents')
    await piece(a, 'cl_memo_assurance'); expect(await etape(a)).toBe('attente_verif')
    // attestation seule : manque doc
    const b = await nouveau('Att'); await piece(b, 'cl_memo_assurance'); expect(await etape(b)).toBe('attente_documents')
    // avis d’impôt + attestation sans photo : Attente vérif directement
    const c = await nouveau('Docs'); await piece(c, 'cl_carte_grise'); await piece(c, 'cl_memo_assurance'); expect(await etape(c)).toBe('attente_verif')
    // au-delà de la vérif : jamais touché
    await db.query(`update public.dossiers set etape_bureau = 'attente_verif_rg' where id = $1`, [c]); await piece(c, 'cl_bris_2'); expect(await etape(c)).toBe('attente_verif_rg')
  })
})
