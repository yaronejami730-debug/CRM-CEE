import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
// Installation d'une base NEUVE : toutes les migrations, dans l'ordre (schema, documents, puis numéros ; 47_tarifs avant 47_parkings).
import { freshDb } from './harness'
it('toutes les migrations s’appliquent sur une base vide', async () => {
  const dir = `${process.cwd()}/supabase`
  const num = readdirSync(dir).filter((f) => /^\d+_.*\.sql$/.test(f)).sort((a, b) => parseInt(a) - parseInt(b) || (a.includes('tarifs') ? -1 : b.includes('tarifs') ? 1 : a.localeCompare(b)))
  const files = ['schema.sql', 'documents.sql', ...num]
  const db = await freshDb([])
  await db.exec(`create role service_role nologin; grant usage on schema public to service_role; create publication supabase_realtime; create schema cron; create table cron.job (jobid bigserial primary key, jobname text, schedule text, command text); create function cron.schedule(a text, b text, c text) returns bigint language sql as $$ insert into cron.job(jobname,schedule,command) values (a,b,c) returning jobid $$; create function cron.unschedule(a text) returns boolean language sql as $$ select true $$; create schema extensions; create schema net; create function net.http_post(url text, body jsonb default null, params jsonb default null, headers jsonb default null, timeout_milliseconds int default null) returns bigint language sql as $$ select 1::bigint $$; create schema vault; create function auth.role() returns text language sql stable as $$ select coalesce(current_setting('request.jwt.claim.role', true), 'anon') $$; create table vault.decrypted_secrets (name text, decrypted_secret text);`)
  const ok: string[] = [], ko: string[] = []
  for (const f of files) {
    try { await db.exec(readFileSync(`${dir}/${f}`, 'utf8')); ok.push(f) } catch (e) { ko.push(`${f}: ${(e as Error).message.slice(0, 160)}`) }
  }
  expect(ko).toEqual([])
}, 600000)
