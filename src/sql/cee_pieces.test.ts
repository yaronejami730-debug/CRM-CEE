import { readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { asSuper, freshDb } from './harness'

// Étape 170 (CEE) : pièces du portail = avis d'impôt (cl_carte_grise), taxe foncière (cl_memo_assurance), carte d'identité (cl_identite), toutes chiffrées.
const LATER = ['22_portail.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '31_declaration_client.sql', '32_pdf_ou_photo.sql', '33_extraction_auto.sql', '34_documents_chiffres.sql',
  '35_conservation.sql', '36_minimisation.sql', '37_suivi_client.sql', '38_etat_declare.sql', '39_reinitialisation.sql', '40_relance_lead.sql', '41_portail_etapes.sql', '42_suivi_depuis_portail.sql',
  '63_relances_lien.sql', '69_relance_unique.sql', '70_une_photo_obligatoire.sql', '76_declaration_toujours_possible.sql', '170_cee_pieces.sql']
const sql = (f: string) => readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')
const SHA = 'a'.repeat(64)
let db: PGlite

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { throw new Error(`${f}: ${(e as Error).message}`) } }
  await db.exec(sql('170_cee_pieces.sql'))   // rejouable
})

const doc = (d: string, slot: string) => db.query(`select public.portal_register_doc($1, gen_random_uuid(), $2, $3, 1000, 'application/pdf', 'aes-256-gcm-v1')`, [d, slot, SHA])

describe('170 : pièces CEE', () => {
  it('sans date ni assureur : déclaration possible, les 3 pièces manquantes notées et relancées', async () => {
    await asSuper(db)
    const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque) values ('CEE-1') returning id`)).rows[0]!.id
    const c = (await db.query<{ c: { recus: number; attendus: number } }>(`select public.portal_completude($1) c`, [d])).rows[0]!.c
    expect([c.recus, c.attendus]).toEqual([0, 3])
    expect((await db.query<{ m: string[] }>(`select public.lien_relance_manquants($1) m`, [d])).rows[0]!.m).toEqual(['carte_grise', 'attestation', 'identite', 'declaration'])
    await db.exec('set role service_role')
    expect((await db.query<{ r: { premiere: boolean } }>(`select public.portal_declare($1) r`, [d])).rows[0]!.r.premiere).toBe(true)
    await asSuper(db)
    const a = (await db.query<{ details: { manquait: string[] } }>(`select details from public.audit_log where dossier_id = $1 and action = 'declaration_client'`, [d])).rows[0]!
    expect(a.details.manquait).toEqual(['cl_carte_grise', 'cl_memo_assurance', 'cl_identite'])
  })
  it('les 3 pièces chiffrées reçues : 3/3, rien à relancer ; la carte d’identité est rangée à part', async () => {
    await asSuper(db)
    const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque) values ('CEE-2') returning id`)).rows[0]!.id
    for (const s of ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite']) await doc(d, s)
    expect((await db.query<{ c: { recus: number } }>(`select public.portal_completude($1) c`, [d])).rows[0]!.c.recus).toBe(3)
    expect((await db.query<{ m: string[] }>(`select public.lien_relance_manquants($1) m`, [d])).rows[0]!.m).toEqual(['declaration'])
    const k = (await db.query<{ kind: string; label: string }>(`select kind, label from public.dossier_documents where dossier_id = $1 order by kind`, [d])).rows
    expect(k.map((x) => x.kind)).toEqual(['attestation_client', 'carte_grise_client', 'identite_client'])
    expect(k.map((x) => x.label)).toEqual(['Taxe foncière (client)', 'Avis d\'impôt (client)', 'Carte d\'identité (client)'])
  })
  it('pièce inconnue refusée', async () => {
    await asSuper(db)
    const d = (await db.query<{ id: string }>(`insert into public.dossiers (plaque) values ('CEE-3') returning id`)).rows[0]!.id
    await expect(doc(d, 'cl_bris_1')).rejects.toThrow(/Pièce inconnue/)
  })
})
