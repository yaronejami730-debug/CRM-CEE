import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { freshDb } from './harness'

// Le fichier à coller dans le SQL Editor de Supabase : doit passer sur un projet qui a déjà l'ancien CRM (contacts, documents), deux fois de suite.
it('supabase/_tout_en_un.sql s\'applique sans erreur, deux fois de suite', async () => {
  const db = await freshDb(['schema.sql', 'documents.sql'])
  const sql = readFileSync(`${process.cwd()}/supabase/_tout_en_un.sql`, 'utf8')
  await db.exec(sql); await db.exec(sql)
  const r = await db.query<{ n: number }>(`select count(*)::int n from pg_tables where schemaname = 'public'`)
  expect(r.rows[0].n).toBeGreaterThanOrEqual(12)
})
