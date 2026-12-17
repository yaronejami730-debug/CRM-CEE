import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Étape 71 : la vue du technicien expose le lieu du rendez-vous et le parking couvert (itinéraire), sans rien ouvrir de plus.
const T1 = '00000000-0000-0000-0000-0000000071b1'
const T2 = '00000000-0000-0000-0000-0000000071b2'
const LATER = ['31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql', '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql',
  '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql', '45_equipe_et_leads.sql', '47_tarifs_meteo_parkings.sql', '50_vue_technicien_email.sql', '71_vue_technicien_lieu.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite

beforeAll(async () => {
  db = await freshDb()
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('71_vue_technicien_lieu.sql'))   // rejouable
  await asSuper(db)
  for (const [id, mail] of [[T1, 't1@x.fr'], [T2, 't2@x.fr']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = 'technicien', role_key = 'technicien' where id = $1`, [id])
  }
  await db.query(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at, client_adresse, rdv_adresse, rdv_commune, rdv_parking_nom)
    values ('AA-171-AA', $1, now(), '1 rue Client, Paris', '5 avenue RDV, Meaux', 'Meaux', 'Parking Indigo Gare')`, [T1])
})

describe('71 : lieu du rendez-vous dans la vue technicien', () => {
  it('le technicien affecté voit adresse du RDV, commune et parking', async () => {
    await as(db, T1)
    const r = (await db.query<{ rdv_adresse: string; rdv_commune: string; rdv_parking_nom: string }>('select rdv_adresse, rdv_commune, rdv_parking_nom from public.dossiers_tech')).rows
    expect(r).toEqual([{ rdv_adresse: '5 avenue RDV, Meaux', rdv_commune: 'Meaux', rdv_parking_nom: 'Parking Indigo Gare' }])
  })
  it('un autre technicien ne voit rien', async () => {
    await as(db, T2)
    expect((await db.query('select 1 from public.dossiers_tech')).rows).toHaveLength(0)
  })
  it('toujours pas de montants ni d’assurance dans la vue', async () => {
    await asSuper(db)
    const cols = (await db.query<{ column_name: string }>(`select column_name from information_schema.columns where table_name = 'dossiers_tech'`)).rows.map((c) => c.column_name)
    for (const interdit of ['prix_partenaire', 'assureur', 'n_contrat', 'n_sinistre']) expect(cols).not.toContain(interdit)
  })
})
