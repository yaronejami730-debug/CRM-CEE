import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { asSuper, freshDb } from './harness'

// Étape 72 : droits « appels » et « prospection » retirés de tous les rôles, rien d'autre ne change.
describe('72 : retrait des droits Appels et Prospection', () => {
  it('retire les deux droits, garde les autres, rejouable', async () => {
    const db = await freshDb()
    await asSuper(db)
    const sql = readFileSync(`${process.cwd()}/supabase/72_retrait_appels_prospection.sql`, 'utf8')
    await db.exec(sql); await db.exec(sql)
    const r = Object.fromEntries((await db.query<{ key: string; permissions: string[] }>('select key, permissions from public.roles')).rows.map((x) => [x.key, x.permissions]))
    expect(r.admin).toEqual(['dossiers', 'tableau_de_bord', 'contacts', 'reglages', 'utilisateurs', 'modeles', 'rgpd'])
    expect(r.telepro).toEqual([])
    expect(r.technicien).toEqual(['dossiers'])
  })
})
