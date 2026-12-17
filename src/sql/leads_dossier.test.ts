import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

const OP = '00000000-0000-0000-0000-0000000000e1'
const TP = '00000000-0000-0000-0000-0000000000e2'
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, m] of [[OP, 'op@x.fr'], [TP, 'tp@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, m])
  await db.query(`update public.profiles set role = 'operateur', active = true where id = $1`, [OP])
  await db.query(`update public.profiles set role = 'telepro', active = true where id = $1`, [TP])
})

describe('lead → dossier', () => {
  it('crée le dossier avec nom, prénom, email, téléphone ; idempotent ; réservé au super administrateur', async () => {
    await asSuper(db)
    const lead = (await one<{ id: string }>(`insert into public.leads (kind, contact_nom, telephone, email, source) values ('client', 'Jean Pierre Dupont', '0611223344', 'j@x.fr', 'Landing page') returning id`)).id
    for (const who of [OP, TP]) { await as(db, who); expect(await fails(db.query('select public.lead_to_dossier($1)', [lead]))).toMatch(/refusé|permission/) }
    await asSuper(db)
    await db.query(`update public.profiles set role = 'admin', active = true where id = $1`, [OP])
    await as(db, OP)
    const d = (await one<{ r: string }>('select public.lead_to_dossier($1) as r', [lead])).r
    const row = await one<Record<string, string | null>>('select client_prenom, client_nom, client_email, client_telephone, plaque, statut from public.dossiers where id = $1', [d])
    expect(row).toMatchObject({ client_prenom: 'Jean', client_nom: 'Pierre Dupont', client_email: 'j@x.fr', client_telephone: '0611223344', plaque: null, statut: 'Nouveau' })
    expect((await one<{ r: string }>('select public.lead_to_dossier($1) as r', [lead])).r).toBe(d)
    expect((await one<{ statut: string }>('select statut from public.leads where id = $1', [lead])).statut).toBe('Intéressé')
  })
  it('refuse un lead partenaire', async () => {
    await asSuper(db)
    const lead = (await one<{ id: string }>(`insert into public.leads (kind, societe, telephone) values ('partenaire', 'Garage X', '0600000001') returning id`)).id
    await as(db, OP)
    expect(await fails(db.query('select public.lead_to_dossier($1)', [lead]))).toMatch(/Seul un lead client/)
  })
})
