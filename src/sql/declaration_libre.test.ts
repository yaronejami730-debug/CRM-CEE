import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { asSuper, freshDb } from './harness'

// Étape 76 : le client termine sa déclaration même s'il manque des pièces ; seule la date du sinistre reste exigée ; la relance continue.
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql',
  '63_relances_lien.sql', '69_relance_unique.sql', '70_une_photo_obligatoire.sql', '76_declaration_toujours_possible.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('76_declaration_toujours_possible.sql'))   // rejouable
})

describe('76 : déclaration toujours possible', () => {
  it('sans aucune pièce : déclaration enregistrée, ce qui manquait est noté, la relance réclame toujours les pièces', async () => {
    await asSuper(db)
    const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque, date_sinistre) values ('AA-176-AA', current_date - 1) returning id`)).rows[0]!.id
    await db.exec('set role service_role')
    const r = (await db.query<{ r: { premiere: boolean } }>(`select public.portal_declare($1) r`, [d])).rows[0]!.r
    expect(r.premiere).toBe(true)
    await asSuper(db)
    const a = (await db.query<{ details: { manquait: string[] } }>(`select details from public.audit_log where dossier_id = $1 and action = 'declaration_client'`, [d])).rows[0]!
    expect(a.details.manquait).toEqual(['cl_carte_grise', 'cl_memo_assurance', 'cl_bris_1', 'assureur'])
    const m = (await db.query<{ m: string[] }>(`select public.lien_relance_manquants($1) m`, [d])).rows[0]!.m
    expect(m).toEqual(expect.arrayContaining(['carte_grise', 'attestation', 'photo_plan_large']))
    expect(m).not.toContain('declaration')
  })
  it('la date du sinistre reste exigée', async () => {
    await asSuper(db)
    const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque) values ('AA-276-AA') returning id`)).rows[0]!.id
    await db.exec('set role service_role')
    expect(await fails(db.query(`select public.portal_declare($1)`, [d]))).toMatch(/date du sinistre/)
  })
})
