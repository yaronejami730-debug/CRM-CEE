import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// Lot C : le technicien ne lit jamais Facturé / Payé et ne force rien ; un dossier Annulé est clôturé ; l'opérateur gère sans forcer.
const ADMIN = '00000000-0000-0000-0000-0000000000a1'
const OP = '00000000-0000-0000-0000-0000000000d1'
const T1 = '00000000-0000-0000-0000-0000000000b1'
const CAL = '00000000-0000-0000-0000-0000000000c1'
let db: PGlite
let contactCal: string
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const one = async <T>(q: string, params: unknown[] = []) => (await db.query<T>(q, params)).rows[0]

async function dossier(statut: string, extra = '') {
  await asSuper(db)
  return (await one<{ id: string }>(
    `insert into public.dossiers (plaque, technicien_id, statut, sent_to_tech_at, assureur, montant_vitrage, client_nom ${extra ? ', ' + extra.split('=')[0] : ''})
     values ('AA-111-AA', $1, $2, now(), 'AXA', 480, 'Client' ${extra ? ', ' + extra.split('=')[1] : ''}) returning id`, [T1, statut])).id
}

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  for (const [id, mail] of [[ADMIN, 'a@x.fr'], [OP, 'op@x.fr'], [T1, 't@x.fr'], [CAL, 'c@x.fr']]) await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
  await db.query(`update public.profiles set role = 'admin' where id = $1`, [ADMIN])
  await db.query(`update public.profiles set role = 'operateur' where id = $1`, [OP])
  await db.query(`update public.profiles set role = 'calibreur' where id = $1`, [CAL])
  contactCal = (await one<{ id: string }>(`insert into public.contacts (nom, prenom, type) values ('Cal', 'Ibreur', 'Calibreur') returning id`)).id
  await db.query(`insert into public.contacts (nom, prenom, type, telephone) values ('Part', 'Enaire', 'Partenaire', '0600000000')`)
  await db.query(`update public.profiles set contact_id = $1 where id = $2`, [contactCal, CAL])
})

describe('technicien : vue simplifiée, jamais Facturé / Payé', () => {
  it.each([['Facturé'], ['Payé'], ['Garantie vérifiée'], ['Accord assureur']])('dossier « %s » : la vue ne montre pas le statut brut', async (statut) => {
    const id = await dossier(statut)
    await as(db, T1)
    const rows = (await db.query<Record<string, unknown>>(`select * from public.dossiers_tech where id = $1`, [id])).rows
    expect(rows).toHaveLength(1)
    expect('statut' in rows[0]).toBe(false)
    expect(JSON.stringify(rows[0])).not.toMatch(/Factur|Pay|Garantie|Accord/)
    expect(['Ouvert', 'Posé']).toContain(rows[0].statut_technicien)
  })
  it('la table dossiers est illisible, le statut brut aussi', async () => {
    await as(db, T1)
    expect((await db.query(`select statut from public.dossiers`)).rows).toHaveLength(0)   // aucune ligne visible (RLS)
    expect(await fails(db.query(`select statut from public.dossiers_tech`))).toMatch(/column .*statut.* does not exist/)
  })
  it('mapping : Ouvert → Avant pose → Pendant pose → Après pose → Posé → Clos', async () => {
    const m: Record<string, string> = { Nouveau: 'Ouvert', Planifié: 'Ouvert', 'Avant pose': 'Avant pose', 'Pendant pose': 'Pendant pose', 'Après pose': 'Après pose', Posé: 'Posé', Facturé: 'Posé', Payé: 'Posé', Clos: 'Clos', Annulé: 'Clos' }
    for (const [statut, tech] of Object.entries(m)) {
      const id = await dossier(statut); await as(db, T1)
      expect((await one<{ s: string }>(`select statut_technicien s from public.dossiers_tech where id = $1`, [id])).s).toBe(tech)
    }
  })
})

describe('technicien : ne force rien', () => {
  it('force_status, UPDATE direct du statut et lecture du journal sont refusés', async () => {
    const id = await dossier('Avant pose'); await as(db, T1)
    expect(await fails(db.query(`select public.force_status($1, 'Payé', 'je triche')`, [id]))).toMatch(/super administrateur/i)
    await db.query(`update public.dossiers set statut = 'Payé' where id = $1`, [id]).catch(() => undefined)   // refusé ou sans effet : le statut ne bouge pas
    await asSuper(db); expect((await one<{ statut: string }>(`select statut from public.dossiers where id = $1`, [id])).statut).toBe('Avant pose'); await as(db, T1)
    expect((await db.query(`select * from public.audit_log where dossier_id = $1`, [id])).rows).toHaveLength(0)
  })
  it('advance_status : jamais au-delà de Posé, jamais Planifié ni Facturé', async () => {
    const id = await dossier('Avant pose'); await as(db, T1)
    for (const s of ['Facturé', 'Payé', 'Clos', 'Annulé']) expect(await fails(db.query(`select public.advance_status($1, $2)`, [id, s]))).toMatch(/réservé|obsolète|manquantes/i)
    for (const s of ['Planifié', 'Garantie vérifiée']) await db.query(`select public.advance_status($1, $2)`, [id, s]).catch(() => undefined)   // en arrière ou refusé : sans effet
    await asSuper(db); expect((await one<{ statut: string }>(`select statut from public.dossiers where id = $1`, [id])).statut).toBe('Avant pose')
  })
})

describe('opérateur : gère les dossiers, ne force pas, ne lit pas le journal', () => {
  it('ne force pas, ne lit pas l\'audit', async () => {
    const id = await dossier('Nouveau'); await as(db, OP)
    expect(await fails(db.query(`select public.force_status($1, 'Clos', 'test motif')`, [id]))).toMatch(/super administrateur/i)
    await db.query(`update public.dossiers set statut = 'Clos' where id = $1`, [id]).catch(() => undefined)
    expect((await db.query(`select * from public.audit_log`)).rows).toHaveLength(0)
    await asSuper(db); expect((await one<{ statut: string }>(`select statut from public.dossiers where id = $1`, [id])).statut).toBe('Nouveau')
  })
  it('envoie au technicien, avance le suivi administratif', async () => {
    const id = (await dossier('Nouveau')); await asSuper(db); await db.query(`update public.dossiers set sent_to_tech_at = null where id = $1`, [id]); await as(db, OP)
    expect(await fails(db.query(`update public.dossiers set sent_to_tech_at = now() where id = $1`, [id]))).toBeNull()
    expect(await fails(db.query(`select public.advance_status($1, 'Planifié')`, [id]))).toBeNull()
    expect((await one<{ statut: string }>(`select statut from public.dossiers where id = $1`, [id])).statut).toBe('Planifié')
  })
  it('lit les contacts « Calibreur » seulement', async () => {
    await as(db, OP)
    const types = (await db.query<{ type: string }>(`select type from public.contacts`)).rows.map((r) => r.type)
    expect(types).toEqual(['Calibreur'])
    expect(await fails(db.query(`update public.contacts set nom = 'x'`))).toBeNull()   // 0 ligne touchée : aucune policy d'écriture
    expect((await one<{ n: number }>(`select count(*)::int n from public.contacts where nom = 'x'`)).n).toBe(0)
    expect(await fails(db.query(`insert into public.contacts (nom, prenom) values ('a', 'b')`))).toBeTruthy()
  })
})

describe('super administrateur : force avec motif, tracé', () => {
  it('motif obligatoire ; journal avant → après + motif', async () => {
    const id = await dossier('Posé'); await as(db, ADMIN)
    expect(await fails(db.query(`select public.force_status($1, 'Annulé', '')`, [id]))).toMatch(/motif/i)
    expect(await fails(db.query(`select public.force_status($1, 'Annulé', 'client injoignable')`, [id]))).toBeNull()
    const a = await one<{ action: string; motif: string; statut_avant: string; statut_apres: string }>(
      `select action, motif, statut_avant, statut_apres from public.audit_log where dossier_id = $1 and action = 'statut_force'`, [id])
    expect(a).toEqual({ action: 'statut_force', motif: 'client injoignable', statut_avant: 'Posé', statut_apres: 'Annulé' })
  })
})

describe('dossier Annulé = clôturé (migration 24)', () => {
  it('tech_mark est refusé au technicien, pas à l\'administrateur', async () => {
    const id = await dossier('Annulé'); await as(db, T1)
    expect(await fails(db.query(`select public.tech_mark($1, true)`, [id]))).toMatch(/clôturé/)
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.tech_mark($1, true)`, [id]))).toBeNull()
  })
  it('set_calibration est refusé au calibreur', async () => {
    const id = await dossier('Annulé', `calibreur_id=${`'${contactCal}'`}`)
    await asSuper(db); await db.query(`update public.dossiers set sent_to_calibreur_at = now(), calibrage_requis = true where id = $1`, [id]); await as(db, CAL)
    expect(await fails(db.query(`select public.set_calibration($1, 'non_calibre', 'raison')`, [id]))).toMatch(/clôturé/)
  })
  it('un dossier Annulé n\'avance plus', async () => {
    const id = await dossier('Annulé'); await as(db, ADMIN)
    expect(await fails(db.query(`select public.advance_status($1, 'Posé')`, [id]))).toBeNull()
    expect((await one<{ statut: string }>(`select statut from public.dossiers where id = $1`, [id])).statut).toBe('Annulé')
  })
})
