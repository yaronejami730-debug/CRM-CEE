import { readdirSync, readFileSync } from 'node:fs'
import { beforeAll, describe, expect, it } from 'vitest'
import type { PGlite } from '@electric-sql/pglite'
import { as, asSuper, freshDb } from './harness'

// 169 (16/12/2026) : attestation de remise d'un avantage commercial (tables cadeau_*, bucket « cadeaux », administrateur seulement).
// Le harnais crée storage.buckets et storage.objects (avec RLS) : les règles du bucket sont donc vérifiées ici aussi.
const ADMIN = '00000000-0000-0000-0000-0000000169a1', OPE = '00000000-0000-0000-0000-0000000169b1', TECH = '00000000-0000-0000-0000-0000000169c1'
const dir = `${process.cwd()}/supabase`
const sql = (f: string) => readFileSync(`${dir}/${f}`, 'utf8')
// toutes les migrations numérotées après le socle du harnais, dans l'ordre (jusqu'à 169 compris)
const LATER = readdirSync(dir).filter((f) => /^\d{2,3}_.*\.sql$/.test(f) && Number(f.split('_')[0]) >= 31 && Number(f.split('_')[0]) <= 169)
  .sort((a, b) => Number(a.split('_')[0]) - Number(b.split('_')[0]) || a.localeCompare(b))
let db: PGlite, dossier = '', avantage = '', attestation = '', preuve = ''
const rows = async <T>(q: string, p: unknown[] = []) => (await db.query<T>(q, p)).rows
const fails = async (p: Promise<unknown>) => { try { await p; return null } catch (e) { return (e as Error).message } }
const echecs: string[] = []
const u = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const SHA = 'a'.repeat(64)
const piece = (o: { id: string; kind: string; version?: number | null; path?: string }) => db.query(
  `insert into public.cadeau_pieces (id, avantage_id, dossier_id, kind, version, label, path, sha256, mime, size) values ($1, $2, $3, $4, $5, $6, $7, $8, 'application/pdf', 1000)`,
  [o.id, avantage, dossier, o.kind, o.version ?? null, `Pièce ${o.kind}`, o.path ?? `${avantage}/${o.id}.pdf`, SHA])

beforeAll(async () => {
  db = await freshDb()
  await asSuper(db)
  await db.exec(`do $$ begin if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if; end $$; grant usage on schema public to service_role;`)
  for (const f of LATER) { try { await db.exec(sql(f)) } catch (e) { echecs.push(`${f}: ${(e as Error).message}`) } }
  for (const [id, mail, role] of [[ADMIN, 'a169@x.fr', 'admin'], [OPE, 'o169@x.fr', 'operateur'], [TECH, 't169@x.fr', 'technicien']]) {
    await db.query(`insert into auth.users (id, email) values ($1, $2)`, [id, mail])
    await db.query(`update public.profiles set role = $2, role_key = $2, nom = $3 where id = $1`, [id, role, `Nom ${role}`])
  }
  dossier = (await rows<{ id: string }>(`insert into public.dossiers (plaque, technicien_id, sent_to_tech_at) values ('AA-169-AA', $1, now()) returning id`, [TECH]))[0]!.id
}, 240_000)

describe('169 : attestation de remise d’un avantage commercial', () => {
  it('la migration passe et se rejoue deux fois', async () => {
    expect(echecs.filter((e) => e.startsWith('169_'))).toEqual([])
    await asSuper(db)
    await db.exec(sql('169_attestation_cadeau.sql'))
    await db.exec(sql('169_attestation_cadeau.sql'))
    expect(await rows(`select public, file_size_limit from storage.buckets where id = 'cadeaux'`)).toEqual([{ public: false, file_size_limit: 20971520 }])
    expect((await rows<{ value: { seuilAlerte: number; signataireQualite: string } }>(`select value from public.app_settings where key = 'cadeaux'`))[0]!.value)
      .toMatchObject({ seuilAlerte: 3000, signataireQualite: 'Président', mentionDevis: false })
  })

  it('l’administrateur lit et écrit l’avantage et les pièces ; chaque pièce est journalisée', async () => {
    await as(db, ADMIN)
    avantage = (await rows<{ id: string }>(`insert into public.cadeau_avantages (dossier_id, dossier_numero, client_nom, saisie) values ($1, 'D-26-0169', 'Dupont', '{"type":"cheque","valeur":50}') returning id`, [dossier]))[0]!.id
    // upsert sur dossier_id (enregistrerSaisie du CRM)
    await db.query(`insert into public.cadeau_avantages (dossier_id, client_nom, saisie) values ($1, 'Dupont Éloïse', '{"type":"objet"}')
      on conflict (dossier_id) do update set client_nom = excluded.client_nom, saisie = excluded.saisie`, [dossier])
    expect(await rows(`select id, client_nom, saisie->>'type' as t, updated_by from public.cadeau_avantages where dossier_id = $1`, [dossier]))
      .toEqual([{ id: avantage, client_nom: 'Dupont Éloïse', t: 'objet', updated_by: ADMIN }])
    attestation = u(1); preuve = u(2)
    await piece({ id: attestation, kind: 'attestation', version: 1 })
    await piece({ id: preuve, kind: 'capture' })
    expect((await rows<{ n: number }>(`select count(*)::int n from public.cadeau_pieces where avantage_id = $1`, [avantage]))[0]!.n).toBe(2)
    // contraintes : version obligatoire pour une attestation, interdite pour une preuve ; version unique ; chemin canonique
    expect(await fails(piece({ id: u(3), kind: 'attestation' }))).toMatch(/cadeau_pieces_chk/)
    expect(await fails(piece({ id: u(3), kind: 'capture', version: 2 }))).toMatch(/cadeau_pieces_chk/)
    expect(await fails(piece({ id: u(3), kind: 'attestation', version: 1 }))).toMatch(/cadeau_pieces_version_uq|duplicate|unique/i)
    expect(await fails(piece({ id: u(3), kind: 'capture', path: `${avantage}/../x.pdf` }))).toMatch(/cadeau_pieces_chk/)
    expect(await fails(piece({ id: u(3), kind: 'espèces' }))).toMatch(/cadeau_pieces_chk/)
    await asSuper(db)
    const j = await rows<{ action: string; user_id: string; kind: string; version: number | null }>(
      `select action, user_id, details->>'kind' as kind, (details->>'version')::int as version from public.audit_log where dossier_id = $1 and action like 'cadeau_%' order by id`, [dossier])
    expect(j).toEqual([{ action: 'cadeau_attestation', user_id: ADMIN, kind: 'attestation', version: 1 }, { action: 'cadeau_preuve', user_id: ADMIN, kind: 'capture', version: null }])
  })

  it('opérateur, technicien et anonyme : rien à lire, rien à écrire', async () => {
    for (const qui of [OPE, TECH]) {
      await as(db, qui)
      expect(await rows(`select id from public.cadeau_avantages`)).toEqual([])
      expect(await rows(`select id from public.cadeau_pieces`)).toEqual([])
      expect(await fails(db.query(`insert into public.cadeau_avantages (dossier_id) values (null)`))).toMatch(/row-level security|policy/i)
      expect(await fails(piece({ id: u(10), kind: 'capture' }))).toMatch(/row-level security|policy/i)
      expect((await rows(`update public.cadeau_avantages set client_nom = 'x' returning id`)).length).toBe(0)
      expect((await rows(`delete from public.cadeau_pieces where id = $1 returning id`, [preuve])).length).toBe(0)
      expect(await rows(`select value from public.app_settings where key = 'cadeaux'`)).toEqual([])
      // bucket « cadeaux » fermé
      expect(await rows(`select name from storage.objects where bucket_id = 'cadeaux'`)).toEqual([])
      expect(await fails(db.query(`insert into storage.objects (bucket_id, name) values ('cadeaux', 'reglages/x.png')`))).toMatch(/row-level security|policy/i)
    }
    await as(db, null)
    for (const t of ['cadeau_avantages', 'cadeau_pieces', 'cadeau_iban', 'cadeau_iban_archive']) expect(await fails(db.query(`select * from public.${t}`))).toMatch(/permission/i)
  })

  it('IBAN chiffré : invisible pour tout compte connecté, administrateur compris', async () => {
    await asSuper(db)
    await db.query(`insert into public.cadeau_iban (avantage_id, chiffre, titulaire) values ($1, $2, 'Dupont')`, [avantage, 'x'.repeat(80)])
    await db.query(`insert into public.cadeau_iban_archive (avantage_id, chiffre, titulaire) values ($1, $2, 'Dupont')`, [avantage, 'y'.repeat(80)])
    expect((await rows<{ j: string }>(`select (conserver_jusqu_au - archive_le::date) >= 3650 as j from public.cadeau_iban_archive`))[0]).toEqual({ j: true })
    for (const qui of [ADMIN, OPE, TECH]) {
      await as(db, qui)
      for (const t of ['cadeau_iban', 'cadeau_iban_archive']) {
        expect(await fails(db.query(`select * from public.${t}`))).toMatch(/permission/i)
        expect(await fails(db.query(`insert into public.${t} (avantage_id, chiffre) values ($1, $2)`, [avantage, 'z'.repeat(80)]))).toMatch(/permission/i)
        expect(await fails(db.query(`delete from public.${t}`))).toMatch(/permission/i)
      }
    }
    await asSuper(db)
    await db.query(`delete from public.cadeau_iban`)
  })

  it('une attestation ne change jamais (sauf la copie jointe au dossier assurance) et ne se supprime pas', async () => {
    await as(db, ADMIN)
    expect(await fails(db.query(`update public.cadeau_pieces set label = 'Autre' where id = $1`, [attestation]))).toMatch(/Pièce comptable/)
    expect(await fails(db.query(`update public.cadeau_pieces set sha256 = $2 where id = $1`, [attestation, 'b'.repeat(64)]))).toMatch(/Pièce comptable/)
    expect(await fails(db.query(`update public.cadeau_pieces set version = 7 where id = $1`, [attestation]))).toMatch(/Pièce comptable/)
    // détacher le dossier ne sert pas de passe-droit pour réécrire la pièce
    expect(await fails(db.query(`update public.cadeau_pieces set dossier_id = null, sha256 = $2 where id = $1`, [attestation, 'b'.repeat(64)]))).toMatch(/Pièce comptable/)
    expect(await fails(db.query(`update public.cadeau_pieces set dossier_id = gen_random_uuid() where id = $1`, [attestation]))).not.toBeNull()
    // suppression : la politique ne la voit pas (0 ligne), et la base la refuse même sans RLS
    expect((await rows(`delete from public.cadeau_pieces where id = $1 returning id`, [attestation])).length).toBe(0)
    await asSuper(db)
    expect(await fails(db.query(`delete from public.cadeau_pieces where id = $1`, [attestation]))).toMatch(/jamais supprimée/)
    expect(await fails(db.query(`update public.cadeau_pieces set path = $2 where id = $1`, [attestation, `${avantage}/${u(99)}.pdf`]))).toMatch(/Pièce comptable/)
    // copie jointe au dossier assurance : posée puis retirée, chaque fois journalisée
    await as(db, ADMIN)
    const doc = u(50)
    expect(await rows(`update public.cadeau_pieces set joint_document_id = $2 where id = $1 returning joint_document_id`, [attestation, doc])).toEqual([{ joint_document_id: doc }])
    expect(await rows(`update public.cadeau_pieces set joint_document_id = null where id = $1 returning joint_document_id`, [attestation])).toEqual([{ joint_document_id: null }])
    await asSuper(db)
    expect((await rows<{ action: string }>(`select action from public.audit_log where dossier_id = $1 and action like 'cadeau_%assurance' order by id`, [dossier])).map((r) => r.action))
      .toEqual(['cadeau_joint_assurance', 'cadeau_retire_assurance'])
  })

  it('une preuve se retire ; son fichier ne s’efface qu’une fois la pièce supprimée', async () => {
    await as(db, ADMIN)
    const nom = `${avantage}/${preuve}.pdf`
    await db.query(`insert into storage.objects (bucket_id, name) values ('cadeaux', $1)`, [nom])
    await db.query(`insert into storage.objects (bucket_id, name) values ('cadeaux', $1)`, [`${avantage}/${attestation}.pdf`])
    expect((await rows(`delete from storage.objects where bucket_id = 'cadeaux' and name = $1 returning id`, [nom])).length).toBe(0)   // pièce encore là
    expect((await rows(`delete from public.cadeau_pieces where id = $1 returning id`, [preuve])).length).toBe(1)
    expect((await rows(`delete from storage.objects where bucket_id = 'cadeaux' and name = $1 returning id`, [nom])).length).toBe(1)
    // fichier d'une attestation : jamais effaçable ; signature de la société (réglages) : remplaçable
    expect((await rows(`delete from storage.objects where bucket_id = 'cadeaux' and name = $1 returning id`, [`${avantage}/${attestation}.pdf`])).length).toBe(0)
    await db.query(`insert into storage.objects (bucket_id, name) values ('cadeaux', 'reglages/signature-societe.png')`)
    expect((await rows(`delete from storage.objects where bucket_id = 'cadeaux' and name = 'reglages/signature-societe.png' returning id`)).length).toBe(1)
  })

  it('type de document attestation_avantage accepté, les 17 anciens aussi', async () => {
    await asSuper(db)
    const kinds = ['cession', 'ordre', 'devis', 'facture', 'attestation_garantie', 'accord', 'preuve_notif', 'rapport_calibrage', 'echange', 'autre',
      'ordre_reparation', 'signe_electroniquement', 'pv_livraison', 'attestation_client', 'carte_grise_client', 'devis_reseauglace', 'facture_fournisseur', 'attestation_avantage']
    const def = (await rows<{ d: string }>(`select pg_get_constraintdef(oid) d from pg_constraint where conname = 'dossier_documents_kind_check'`))[0]!.d
    for (const k of kinds) expect(def).toContain(`'${k}'`)
    expect(def.match(/'[a-z_]+'/g)?.length).toBe(18)
    const ins = (k: string) => db.query(`insert into public.dossier_documents (id, dossier_id, kind, label, path, mime) values ($1, $2, $3, 'x', $4, 'application/pdf')`, [u(200), dossier, k, `${dossier}/${u(200)}.pdf`])
    await db.exec('begin')
    await ins('attestation_avantage')
    await db.exec('rollback')
    expect(await fails(ins('attestation'))).toMatch(/dossier_documents_kind_check/)
  })

  // 17/12/2026 : un dossier dont l'IBAN est encore dans cadeau_iban ne se supprime pas (sinon l'IBAN restait en base active, introuvable)
  it('dossier avec un IBAN en base active : suppression refusée, acceptée une fois l’IBAN retiré ; un dossier sans IBAN se supprime', async () => {
    const MSG = /Retirez d’abord l’IBAN du virement \(onglet Marge\) avant de supprimer ce dossier\./
    await asSuper(db)
    await db.query(`insert into public.cadeau_iban (avantage_id, chiffre, titulaire) values ($1, $2, 'Dupont')`, [avantage, 'x'.repeat(80)])
    // par la fonction du CRM (administrateur) : refus, toute la transaction est annulée (dossier là, pas de journal « dossier_supprime »)
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.supprimer_dossier($1)`, [dossier]))).toMatch(MSG)
    await asSuper(db)
    // et même directement, sans passer par la fonction (page RGPD, clé de service)
    expect(await fails(db.query(`delete from public.dossiers where id = $1`, [dossier]))).toMatch(MSG)
    expect((await rows(`select id from public.dossiers where id = $1`, [dossier])).length).toBe(1)
    expect((await rows(`select id from public.audit_log where dossier_id = $1 and action = 'dossier_supprime'`, [dossier])).length).toBe(0)
    expect((await rows(`select avantage_id from public.cadeau_iban where avantage_id = $1`, [avantage])).length).toBe(1)
    // un autre dossier, sans cadeau : la suppression par le CRM passe
    const autre = (await rows<{ id: string }>(`insert into public.dossiers (plaque) values ('BB-169-BB') returning id`))[0]!.id
    await as(db, ADMIN)
    expect(await fails(db.query(`select public.supprimer_dossier($1)`, [autre]))).toBeNull()
    await asSuper(db)
    expect((await rows(`select id from public.dossiers where id = $1`, [autre])).length).toBe(0)
    // IBAN retiré (« Virement fait », fonction cadeau-iban) : l'archive seule ne bloque pas, le test suivant supprime le dossier
    await db.query(`delete from public.cadeau_iban where avantage_id = $1`, [avantage])
    expect((await rows(`select id from public.cadeau_iban_archive where avantage_id = $1`, [avantage])).length).toBeGreaterThan(0)
  })

  it('dossier supprimé : l’avantage et ses pièces restent (dossier_id vide), avec numéro et nom recopiés', async () => {
    await as(db, ADMIN)
    await piece({ id: u(4), kind: 'facture_achat' })
    await asSuper(db)
    await db.query(`delete from public.dossiers where id = $1`, [dossier])
    expect(await rows(`select dossier_id, dossier_numero, client_nom from public.cadeau_avantages where id = $1`, [avantage])).toEqual([{ dossier_id: null, dossier_numero: 'D-26-0169', client_nom: 'Dupont Éloïse' }])
    expect(await rows(`select kind, dossier_id from public.cadeau_pieces where avantage_id = $1 order by kind`, [avantage]))
      .toEqual([{ kind: 'attestation', dossier_id: null }, { kind: 'facture_achat', dossier_id: null }])
    // l'avantage ne disparaît pas tant qu'il a des pièces
    expect(await fails(db.query(`delete from public.cadeau_avantages where id = $1`, [avantage]))).toMatch(/foreign key|violates/i)
  })

  it('fonctions des déclencheurs fermées aux navigateurs', async () => {
    await asSuper(db)
    for (const f of ['cadeau_pieces_journal', 'cadeau_pieces_garde', 'cadeau_avantages_maj', 'cadeau_dossier_suppression'])
      for (const r of ['anon', 'authenticated'])
        expect((await rows<{ p: boolean }>(`select has_function_privilege($1, $2, 'execute') p`, [r, `public.${f}()`]))[0]!.p).toBe(false)
  })
})
