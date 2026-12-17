import { describe, expect, it } from 'vitest'
import { freshDb } from './harness'

describe('migrations 01→06', () => {
  it('s\'appliquent sans erreur, deux fois de suite (rejouables)', async () => {
    const files = ['schema.sql', 'documents.sql', '01_fondations_dossiers.sql', '02_photos.sql', '03_checklist.sql', '04_documents.sql', '06_export.sql']
    const db = await freshDb(files)
    for (const f of files.slice(2)) {
      const { readFileSync } = await import('node:fs')
      await db.exec(readFileSync(`${process.cwd()}/supabase/${f}`, 'utf8'))
    }
    const r = await db.query<{ n: number }>(`select count(*)::int n from pg_tables where schemaname='public'`)
    expect(r.rows[0].n).toBeGreaterThan(10)
  })
})
