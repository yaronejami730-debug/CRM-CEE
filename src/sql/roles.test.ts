import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const ADMIN2 = '00000000-0000-0000-0000-0000000000a2'
const T1 = '00000000-0000-0000-0000-0000000000b1'
let db: PGlite
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [ADMIN2, 'a2@x.fr'], [T1, 't@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id in ($1, $2)`, [ADMIN, ADMIN2])
})

describe('rôles : valeurs par défaut', () => {
  it('les 5 rôles intégrés existent avec les droits que l\'application accordait déjà', async () => {
    await asSuper(db)
    const r = Object.fromEntries((await db.query<{ key: string; permissions: string[]; base: string; label: string }>(`select * from public.roles`)).rows.map((x) => [x.key, x]))
    expect(Object.keys(r).sort()).toEqual(['admin', 'calibreur', 'operateur', 'technicien', 'telepro'])
    expect(r.admin.permissions.sort()).toEqual(['appels', 'contacts', 'dossiers', 'modeles', 'prospection', 'reglages', 'rgpd', 'tableau_de_bord', 'utilisateurs'])
    expect(r.technicien.permissions).toEqual(['dossiers'])
    expect(r.calibreur.permissions).toEqual(['dossiers'])
    expect(r.telepro.permissions).toEqual(['appels'])
    expect(r.operateur.permissions).toEqual(['dossiers'])
    expect(r.admin.label).toBe('Super administrateur')
  })
  it('un profil existant reçoit role_key = son rôle', async () => {
    await asSuper(db)
    expect((await one<{ role_key: string }>(`select role_key from public.profiles where id = $1`, [T1])).role_key).toBe('technicien')
    expect((await one<{ role_key: string }>(`select role_key from public.profiles where id = $1`, [ADMIN])).role_key).toBe('admin')
  })
})

describe('rôles : gestion', () => {
  it('un non-admin ne peut ni créer ni modifier un rôle', async () => {
    await as(db, T1)
    expect(await fails(db.query(`insert into public.roles (key, label, base) values ('x1', 'X', 'admin')`))).toBeTruthy()
    await db.query(`update public.roles set permissions = '{contacts}' where key = 'technicien'`)
    await asSuper(db)
    expect((await one<{ permissions: string[] }>(`select permissions from public.roles where key = 'technicien'`)).permissions).toEqual(['dossiers'])
  })
  it('l\'admin crée un rôle personnalisé, qui impose son niveau d\'accès au profil', async () => {
    await as(db, ADMIN)
    await db.query(`insert into public.roles (key, label, base, permissions) values ('gestionnaire', 'Gestionnaire', 'technicien', '{dossiers,contacts}')`)
    await db.query(`update public.profiles set role_key = 'gestionnaire' where id = $1`, [T1])
    await asSuper(db)
    const p = await one<{ role: string; role_key: string }>(`select role, role_key from public.profiles where id = $1`, [T1])
    expect(p).toEqual({ role: 'technicien', role_key: 'gestionnaire' })
  })
  it('role_key inconnu refusé', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.profiles set role_key = 'inexistant' where id = $1`, [T1]))).toBeTruthy()
  })
  it('on ne peut pas supprimer un rôle intégré ni un rôle utilisé', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`delete from public.roles where key = 'technicien'`))).toMatch(/intégré/)
    expect(await fails(db.query(`delete from public.roles where key = 'gestionnaire'`))).toBeTruthy()
    await db.query(`update public.profiles set role_key = 'technicien' where id = $1`, [T1])
    await db.query(`delete from public.roles where key = 'gestionnaire'`)
  })
  it('le Super administrateur ne peut pas être déclassé ni perdre ses droits', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.roles set permissions = '{dossiers}' where key = 'admin'`))).toMatch(/Super administrateur/)
    expect(await fails(db.query(`update public.roles set base = 'technicien' where key = 'admin'`))).toMatch(/niveau/)
  })
  it('on peut ajuster les droits d\'un rôle intégré (hors admin) et revenir au défaut', async () => {
    await as(db, ADMIN)
    await db.query(`update public.roles set permissions = '{dossiers,contacts}' where key = 'technicien'`)
    await db.query(`update public.roles set permissions = '{dossiers}' where key = 'technicien'`)
  })
})

describe('rôles : garde-fous conservés', () => {
  it('rétrograder le dernier admin reste impossible, même via role_key', async () => {
    await as(db, ADMIN)
    await db.query(`insert into public.roles (key, label, base, permissions) values ('simple', 'Simple', 'technicien', '{dossiers}')`)
    await db.query(`update public.profiles set role_key = 'simple' where id = $1`, [ADMIN2])   // il reste ADMIN : ok
    expect(await fails(db.query(`update public.profiles set role_key = 'simple' where id = $1`, [ADMIN]))).toMatch(/dernier administrateur/)
  })
  it('un utilisateur ne peut pas se donner un autre rôle', async () => {
    await as(db, T1)
    await fails(db.query(`update public.profiles set role_key = 'admin' where id = $1`, [T1]))
    await asSuper(db)
    expect((await one<{ role: string }>(`select role from public.profiles where id = $1`, [T1])).role).toBe('technicien')
  })
  it('les changements de rôle sont journalisés', async () => {
    await asSuper(db)
    expect((await one<{ n: number }>(`select count(*)::int n from public.audit_log where action = 'role'`)).n).toBeGreaterThan(0)
  })
})
