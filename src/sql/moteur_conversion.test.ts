import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { expect, it } from 'vitest'
it('moteur de conversion (SQL 136) : posés, tests exclus, plateformes, dépenses', async () => {
  const db = new PGlite()
  await db.exec(`create role anon; create role authenticated; create schema auth;
  create function auth.role() returns text language sql as $$ select 'service_role'::text $$;
  create function auth.uid() returns uuid language sql as $$ select null::uuid $$;
  create function public.is_admin() returns boolean language sql as $$ select false $$;
  create function public.is_active() returns boolean language sql as $$ select false $$;
  create table public.ev (q text, t text);
  create function public.dossier_evenement(p_dossier uuid, p_quoi text, p_avant text, p_apres text, p_immediat boolean default true) returns void language sql as $$ insert into public.ev values (p_quoi, p_apres) $$;
  create table public.dossiers (id uuid primary key default gen_random_uuid(), numero text, purged_at timestamptz, statut text, etape_bureau text, tech_done_at timestamptz, date_intervention date, heure_intervention time, statut_change_at timestamptz, updated_at timestamptz default now(), created_at timestamptz default now(), client_telephone text, client_email text, client_nom text, pose_suspendue_at timestamptz);
  create table public.leads (id uuid primary key default gen_random_uuid(), kind text, source text, demande_at timestamptz, created_at timestamptz default now(), dossier_id uuid, telephone text, email text, contact_nom text);
  create table public.pub_depenses (jour date, plateforme text, campagne_id text, campagne text, depense numeric, impressions bigint, clics bigint, conversions numeric, maj_at timestamptz);
  create table public.ads_stats (jour date, plateforme text, cout numeric, clics int, impressions int); create table public.tech_creneaux (id serial, dossier_id uuid, debut timestamptz, choisi_at timestamptz, annule_at timestamptz); create table public.dossier_changements (id serial, quoi text);
  insert into ads_stats values ('2026-11-01', 'google', 50.52, 10, 100), ('2026-11-03', 'google', 120, 20, 200);
  insert into dossiers (id, numero, statut, etape_bureau, created_at, client_telephone, client_email, date_intervention) values
   ('00000000-0000-0000-0000-000000000029', 'D-29', 'Nouveau', 'attente_documents', '2026-11-21', '06 11 22 33 44', 'a@b.fr', null),
   ('00000000-0000-0000-0000-000000000043', 'D-43', 'Posé', 'attente_facturation', '2026-11-24', '0611223344', 'A@b.fr', '2026-11-26'),
   ('00000000-0000-0000-0000-000000000046', 'D-46', 'Posé', 'attente_facturation', '2026-11-22', '0700000000', 'c@d.fr', '2026-11-27'),
   ('00000000-0000-0000-0000-000000000031', 'D-31', 'Nouveau', 'attente_facturation', '2026-11-22', '0799999999', 'e@f.fr', '2026-11-28'),
   ('00000000-0000-0000-0000-000000000020', 'D-20', 'Posé', 'attente_facturation', '2026-11-22', '07 83 25 91 57', 'x@y.fr', '2026-11-28');
  insert into leads (kind, source, dossier_id, demande_at, telephone, email) values
   ('client', 'LeadGold · Meta', '00000000-0000-0000-0000-000000000029', '2026-11-21', '0611223344', 'a@b.fr'),
   ('client', 'LeadGold · Google', '00000000-0000-0000-0000-000000000046', '2026-11-22', '0700000000', 'c@d.fr'),
   ('client', 'LeadGold · Google', null, '2026-11-23', '0612121212', 'g@h.fr'),
   ('client', 'LeadGold · Direct', null, '2026-11-28', '0783259157', 'q@r.fr');`)
  await db.exec(readFileSync('supabase/133_pose_suspendue.sql', 'utf8').replace(/alter table public.dossier_changements[\s\S]*$/, ''))
  await db.exec(readFileSync('supabase/134_cadeau_acquisition.sql', 'utf8'))
  await db.exec(`insert into pub_saisies (plateforme, du, au, depense, impressions, clics, conversions) values ('google', '2026-11-17', '2026-12-01', 712, 3237, 345, 68)`)
  const sql = readFileSync('supabase/136_moteur_conversion.sql', 'utf8')
  await db.exec(sql); await db.exec(sql)
  const s = (await db.query<{ s: any }>(`select public.stats_acquisition('2026-11-17', '2026-12-01') s`)).rows[0]!.s
  expect(s.leads).toBe(3)          // le lead test exclu
  expect(s.acquis).toBe(2)         // D-43 et D-46, pas D-20 (test) ni D-31
  const g = s.par_plateforme.find((p: any) => p.plateforme === 'google'), m = s.par_plateforme.find((p: any) => p.plateforme === 'meta')
  expect(g.leads).toBe(2); expect(g.acquis).toBe(1); expect(Number(g.depense)).toBe(712)
  expect(m.acquis).toBe(1)         // D-43 attribué à Meta par le même client
  expect(s.meta_sans_depense).toBe(true)
  const tout = (await db.query<{ s: any }>(`select public.stats_acquisition('2026-11-01', '2026-12-01') s`)).rows[0]!.s
  expect(Number(tout.depense)).toBeCloseTo(882.52)
  // étape remise : D-31 n'est plus en attente de facturation
  expect((await db.query<{ e: string }>(`select etape_bureau e from dossiers where numero = 'D-31'`)).rows[0]!.e).toBe('intervention_en_cours')
  expect((await db.query<{ e: string }>(`select etape_bureau e from dossiers where numero = 'D-43'`)).rows[0]!.e).toBe('attente_facturation')
})
