import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'

// Environnement Supabase minimal : rôles, schéma auth, schéma storage, auth.uid() lu depuis un réglage de session.
const STUB = `
create role anon nologin; create role authenticated nologin;
create schema auth; create schema storage;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create table auth.mfa_factors (id uuid primary key default gen_random_uuid(), user_id uuid, status text);
create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create table storage.buckets (id text primary key, name text, public boolean default false, file_size_limit bigint, allowed_mime_types text[]);
create table storage.objects (id uuid primary key default gen_random_uuid(), bucket_id text, name text, owner uuid);
alter table storage.objects enable row level security;
create function storage.foldername(name text) returns text[] language sql as $$ select (string_to_array(name, '/'))[1:array_length(string_to_array(name, '/'), 1) - 1] $$;
grant usage on schema public, auth, storage to anon, authenticated;
alter default privileges in schema public grant all on tables to anon, authenticated;
alter default privileges in schema public grant all on sequences to anon, authenticated;
alter default privileges in schema public grant execute on functions to anon, authenticated;
grant all on all tables in schema storage to authenticated;
grant select on auth.users to authenticated;
`
const FILES = ['schema.sql', 'documents.sql', '01_fondations_dossiers.sql', '02_photos.sql', '03_checklist.sql', '04_documents.sql', '06_export.sql', '07_securite.sql', '08_envoi.sql', '09_calibreur.sql', '10_droits.sql', '11_recentrage.sql', '12_modele_checklist.sql', '13_donnees_sensibles.sql', '14_durcissement.sql', '15_calibreur_photos.sql', '16_leads.sql', '17_roles.sql',
  '18_donnees.sql', '19_roles_operateur.sql', '20_statuts.sql', '21_audit_liens.sql', '22_portail.sql', '23_checklist_tech.sql', '24_statuts_suite.sql', '25_documents_staff.sql', '26_export_staff.sql', '27_portail_fermeture.sql', '28_portail_avance.sql', '29_leads_dossier.sql', '30_statuts_process.sql']

export async function freshDb(files: string[] = FILES) {
  const db = new PGlite()
  await db.exec(STUB)
  for (const f of files) {
    try { await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8')) }
    catch (e) { throw new Error(`${f}: ${(e as Error).message}`) }
  }
  // Les comptes de test sont actifs d'emblée ; la vraie règle (inactif par défaut) est vérifiée dans un test dédié qui retire ce déclencheur.
  await db.exec(`create function public.zz_test_activate() returns trigger language plpgsql as $$ begin update public.profiles set active = true where id = new.id; return new; end $$;
    create trigger zz_test_activate after insert on auth.users for each row execute function public.zz_test_activate();`)
  return db
}

export async function as(db: PGlite, uid: string | null, aal: 'aal1' | 'aal2' = 'aal1') {
  await db.exec('reset role')
  await db.query(`select set_config('request.jwt.claim.sub', $1, false)`, [uid ?? ''])
  await db.query(`select set_config('request.jwt.claims', $1, false)`, [JSON.stringify({ sub: uid ?? '', aal })])
  await db.exec(uid ? 'set role authenticated' : 'set role anon')
}
export const asSuper = async (db: PGlite) => { await db.exec('reset role') }
