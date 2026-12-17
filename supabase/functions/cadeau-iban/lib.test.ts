import { describe, expect, it } from 'vitest'
import { aadArchive, aadIban, actionEnregistrer, actionLire, actionRetirer, b64, filtreLigne, IBAN_CHANGE, ibanCompact, ibanFin, ibanValide, lignesTouchees, lireCorps, lireTexteBorne,
  MAX_CORPS, nettoyerTitulaire, SANS_IBAN, unb64, type Coffre, type Contexte, type LigneCoffre, type Reponse } from './lib'
import * as crm from '../../../src/cadeaux/iban'
import { decryptBytes, encryptBytes, parseKeyRing } from '../_shared/crypto'

const FR = 'FR76 3000 6000 0112 3456 7890 189'   // IBAN d'exemple (clé juste)
const DOSSIER = '0f8fad5b-d9cb-469f-a165-70867728950e'

describe('cadeau-iban : contrôle de l’IBAN (même règle que le CRM)', () => {
  const exemples = [FR, 'fr7630006000011234567890189', 'FR76-3000-6000-0112-3456-7890-189', 'FR76\u00a03000\u202f6000 0112 3456 7890 189', 'DE89 3704 0044 0532 0130 00',
    'GB82 WEST 1234 5698 7654 32', 'BE68 5390 0754 7034', 'FR76 3000 6000 0112 3456 7890 188', 'FR76 3000 6000 0112 3456 7890 18', 'XX00 1234', '', 'FR7630006000011234567890189FR',
    'MA64 0115 1900 0001 2050 0053 4921', 'NO93 8601 1117 947', 'DE89 3704 0044 0532 0130 0']
  it('valide, compacte et coupe exactement comme src/cadeaux/iban.ts', () => {
    for (const x of exemples) {
      expect(ibanValide(x), x).toBe(crm.ibanValide(x))
      expect(ibanCompact(x), x).toBe(crm.ibanCompact(x))
      expect(ibanFin(x), x).toBe(crm.ibanFin(x))
    }
  })
  it('clé modulo 97, longueur du pays', () => {
    expect(ibanValide(FR)).toBe(true)
    expect(ibanValide('FR76 3000 6000 0112 3456 7890 188')).toBe(false)
    expect(ibanValide('FR76 3000 6000 0112 3456 7890 18')).toBe(false)
    expect(ibanFin(FR)).toBe('0189')
  })
})

describe('cadeau-iban : corps de la requête', () => {
  const ok = (o: unknown) => lireCorps(JSON.stringify(o))
  it('enregistrer : IBAN compacté, titulaire nettoyé, dossier en minuscules', () => {
    expect(ok({ action: 'enregistrer', dossier: DOSSIER.toUpperCase(), iban: FR, titulaire: '  Mme\tÉloïse   DUPONT \n' }))
      .toEqual({ ok: true, corps: { action: 'enregistrer', dossier: DOSSIER, iban: 'FR7630006000011234567890189', titulaire: 'Mme Éloïse DUPONT' } })
  })
  it('lire / retirer : seul le dossier compte', () => {
    expect(ok({ action: 'lire', dossier: DOSSIER, iban: 'ignoré' })).toEqual({ ok: true, corps: { action: 'lire', dossier: DOSSIER } })
    expect(ok({ action: 'retirer', dossier: DOSSIER })).toEqual({ ok: true, corps: { action: 'retirer', dossier: DOSSIER } })
  })
  it('refus, sans jamais recopier l’IBAN dans le message', () => {
    const faux = 'FR76 3000 6000 0112 3456 7890 188'
    const r = ok({ action: 'enregistrer', dossier: DOSSIER, iban: faux, titulaire: 'Dupont' })
    expect(r.ok).toBe(false)
    expect(JSON.stringify(r)).not.toContain('0188')
    expect(ok({ action: 'enregistrer', dossier: DOSSIER, iban: FR, titulaire: '   ' })).toEqual({ ok: false, error: 'Titulaire du compte manquant.' })
    expect(ok({ action: 'enregistrer', dossier: DOSSIER, iban: 12, titulaire: 'Dupont' }).ok).toBe(false)
    expect(ok({ action: 'supprimer', dossier: DOSSIER })).toEqual({ ok: false, error: 'Action inconnue.' })
    expect(ok({ action: 'lire', dossier: '../dossiers' })).toEqual({ ok: false, error: 'Dossier invalide.' })
    expect(ok({ action: 'lire' })).toEqual({ ok: false, error: 'Dossier invalide.' })
    expect(lireCorps('pas du json')).toEqual({ ok: false, error: 'Requête invalide.' })
    expect(lireCorps('[1,2]')).toEqual({ ok: false, error: 'Requête invalide.' })
    expect(lireCorps('null')).toEqual({ ok: false, error: 'Requête invalide.' })
  })
  it('titulaire : caractères invisibles retirés, 140 caractères au plus', () => {
    expect(nettoyerTitulaire('Du\u200bpont\u0007 Jean')).toBe('Du pont Jean')
    expect(nettoyerTitulaire('x'.repeat(300))).toHaveLength(140)
    expect(nettoyerTitulaire(null)).toBe('')
  })
})

describe('cadeau-iban : lecture bornée du corps', () => {
  const req = (corps: string, entetes: Record<string, string> = {}) => new Request('https://x/functions/v1/cadeau-iban', { method: 'POST', body: corps, headers: entetes })
  it('lit un petit corps', async () => {
    expect(await lireTexteBorne(req('{"action":"lire"}'))).toBe('{"action":"lire"}')
  })
  it('refuse un corps trop gros, annoncé ou non', async () => {
    expect(await lireTexteBorne(req('x'.repeat(MAX_CORPS + 1)))).toBeNull()
    expect(await lireTexteBorne(req('{}', { 'content-length': String(MAX_CORPS + 50) }))).toBeNull()
    expect(await lireTexteBorne(req('x'.repeat(MAX_CORPS)))).toHaveLength(MAX_CORPS)
  })
})

describe('cadeau-iban : chiffrement lié à sa ligne', () => {
  const ring = parseKeyRing(`1:${'11'.repeat(32)},2:${'22'.repeat(32)}`)!
  it('base64 aller-retour, et un chiffré recopié vers une autre ligne ne se déchiffre pas', async () => {
    const clair = new TextEncoder().encode('FR7630006000011234567890189')
    const c = b64(await encryptBytes(ring, clair, aadIban('A1')))
    expect(c.length).toBeGreaterThanOrEqual(20); expect(c.length).toBeLessThanOrEqual(400)   // bornes de la colonne chiffre (SQL 169)
    expect(c).not.toContain('FR76')
    expect(new TextDecoder().decode(await decryptBytes(ring, unb64(c), aadIban('A1')))).toBe('FR7630006000011234567890189')
    await expect(decryptBytes(ring, unb64(c), aadIban('A2'))).rejects.toThrow()
    await expect(decryptBytes(ring, unb64(c), aadArchive('A1'))).rejects.toThrow()
  })
  it('AAD distincts pour la base active et l’archive', () => {
    expect(aadIban('x')).toBe('cadeau-iban:x')
    expect(aadArchive('x')).toBe('cadeau-iban-archive:x')
  })
})

// ---------- Actions (17/12/2026) : remplacement archivé, retrait de la seule ligne lue, jamais d'IBAN complet ailleurs que dans « lire » ----------

const AV = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const A = ibanCompact(FR)                                   // IBAN en place (fin 0189)
const B = ibanCompact('DE89 3704 0044 0532 0130 00')        // nouvel IBAN (fin 3000)
const C = ibanCompact('GB82 WEST 1234 5698 7654 32')        // IBAN arrivé entre-temps par un autre onglet (fin 5432)

/** Faux coffre en mémoire : même contrat que l'accès PostgREST de index.ts (écritures conditionnelles sur le chiffré lu) */
function fauxCoffre(depart: LigneCoffre | null, o: { echec?: Partial<Record<'lire' | 'archiver' | 'majAvantage' | 'journal' | 'ecrire', boolean>>; entreTemps?: () => void } = {}) {
  const etat = { ligne: depart ? { ...depart } : null as LigneCoffre | null, archives: [] as { id: string; chiffre: string; titulaire: string | null }[],
    majs: [] as Record<string, unknown>[], journal: [] as { action: string; details: Record<string, unknown> }[], appels: [] as string[] }
  const coffre: Coffre = {
    lire: async () => { etat.appels.push('lire'); return o.echec?.lire ? 'erreur' : etat.ligne ? { ...etat.ligne } : null },
    ajouter: async (l) => {
      etat.appels.push('ajouter'); o.entreTemps?.()
      if (o.echec?.ecrire) return 'erreur'
      if (etat.ligne) return 'change'
      etat.ligne = { chiffre: l.chiffre, titulaire: l.titulaire }; return 'ok'
    },
    remplacer: async (ancien, l) => {
      etat.appels.push('remplacer'); o.entreTemps?.()
      if (o.echec?.ecrire) return 'erreur'
      if (etat.ligne?.chiffre !== ancien) return 'change'
      etat.ligne = { chiffre: l.chiffre, titulaire: l.titulaire }; return 'ok'
    },
    supprimer: async (ancien) => {
      etat.appels.push('supprimer'); o.entreTemps?.()
      if (o.echec?.ecrire) return 'erreur'
      if (etat.ligne?.chiffre !== ancien) return 'change'
      etat.ligne = null; return 'ok'
    },
    archiver: async (l) => { etat.appels.push('archiver'); if (o.echec?.archiver) return false; etat.archives.push(l); return true },
    majAvantage: async (champs) => { etat.appels.push('majAvantage'); if (o.echec?.majAvantage) return false; etat.majs.push(champs); return true },
    journal: async (action, details) => { etat.appels.push(`journal:${action}`); if (o.echec?.journal) return false; etat.journal.push({ action, details }); return true },
  }
  return { etat, coffre }
}

describe('cadeau-iban : actions enregistrer / lire / retirer (17/12/2026)', () => {
  const ring = parseKeyRing(`1:${'33'.repeat(32)}`)!
  const enc = (s: string) => new TextEncoder().encode(s)
  const dec = (u: Uint8Array) => new TextDecoder().decode(u)
  const chiffrer = async (iban: string) => b64(await encryptBytes(ring, enc(iban), aadIban(AV)))
  const ligne = async (iban: string, titulaire = 'Dupont Éloïse'): Promise<LigneCoffre> => ({ chiffre: await chiffrer(iban), titulaire })
  let n = 0
  const ctx = (coffre: Coffre, retire: string | null = null): Contexte => ({ ring, avantage: { id: AV, iban_retire_at: retire }, coffre,
    uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`, maintenant: () => '2026-12-17T10:00:00.000Z' })
  const lireActif = async (l: LigneCoffre | null) => (l ? dec(await decryptBytes(ring, unb64(l.chiffre), aadIban(AV))) : null)
  const lireArchive = async (x: { id: string; chiffre: string }) => dec(await decryptBytes(ring, unb64(x.chiffre), aadArchive(x.id)))
  /** Rien de ce qui sort (réponse, journal, mise à jour du dossier, archive en clair) ne contient un IBAN complet */
  const sansIbanComplet = (r: Reponse, etat: ReturnType<typeof fauxCoffre>['etat']) => {
    const sortie = JSON.stringify([r.body, etat.journal, etat.majs, etat.archives])
    for (const x of [A, B, C]) { expect(sortie).not.toContain(x); expect(sortie).not.toContain(x.slice(0, 12)) }
  }

  it('enregistrer sans IBAN en place : simple ajout, aucune archive, journal avec la fin seulement', async () => {
    const { etat, coffre } = fauxCoffre(null)
    const r = await actionEnregistrer(ctx(coffre), B, 'Dupont Éloïse')
    expect(r).toEqual({ status: 200, body: { ibanFin: '3000' } })
    expect(await lireActif(etat.ligne)).toBe(B)
    expect(etat.archives).toEqual([])
    expect(etat.majs).toEqual([{ iban_fin: '3000', iban_retire_at: null }])
    expect(etat.journal).toEqual([{ action: 'cadeau_iban_enregistre', details: { fin: '3000' } }])
    expect(etat.appels).not.toContain('remplacer')
    sansIbanComplet(r, etat)
  })

  it('enregistrer avec un IBAN en place : l’ancien est archivé (rechiffré pour l’archive) AVANT d’être remplacé, journal « cadeau_iban_remplace »', async () => {
    const { etat, coffre } = fauxCoffre(await ligne(A, 'Dupont'))
    const r = await actionEnregistrer(ctx(coffre), B, 'Dupont Éloïse')
    expect(r).toEqual({ status: 200, body: { ibanFin: '3000' } })
    expect(etat.appels.indexOf('archiver')).toBeGreaterThan(-1)
    expect(etat.appels.indexOf('archiver')).toBeLessThan(etat.appels.indexOf('remplacer'))
    expect(etat.archives).toHaveLength(1)
    const arc = etat.archives[0]!
    expect(await lireArchive(arc)).toBe(A)
    expect(arc.titulaire).toBe('Dupont')
    await expect(decryptBytes(ring, unb64(arc.chiffre), aadIban(AV))).rejects.toThrow()   // lié à SA ligne d'archive
    expect(await lireActif(etat.ligne)).toBe(B)
    expect(etat.ligne?.titulaire).toBe('Dupont Éloïse')
    expect(etat.journal).toEqual([
      { action: 'cadeau_iban_remplace', details: { fin: '0189', archive: arc.id } },
      { action: 'cadeau_iban_enregistre', details: { fin: '3000' } }])
    sansIbanComplet(r, etat)
  })

  it('enregistrer : archivage impossible → 502, l’IBAN en place n’est pas touché', async () => {
    const depart = await ligne(A)
    const { etat, coffre } = fauxCoffre(depart, { echec: { archiver: true } })
    const r = await actionEnregistrer(ctx(coffre), B, 'Dupont')
    expect(r.status).toBe(502)
    expect(String(r.body.error)).toMatch(/rien n’a été remplacé/)
    expect(etat.ligne).toEqual(depart)
    expect(etat.appels).not.toContain('remplacer')
    expect(etat.majs).toEqual([]); expect(etat.journal).toEqual([])
    sansIbanComplet(r, etat)
  })

  it('enregistrer : base illisible → 502 ; IBAN en place indéchiffrable → 500, rien n’est remplacé', async () => {
    const a = fauxCoffre(null, { echec: { lire: true } })
    expect((await actionEnregistrer(ctx(a.coffre), B, 'Dupont')).status).toBe(502)
    expect(a.etat.appels).toEqual(['lire'])
    const etranger = { chiffre: b64(await encryptBytes(ring, enc(A), aadIban('autre-avantage'))), titulaire: 'X' }
    const b = fauxCoffre(etranger)
    const r = await actionEnregistrer(ctx(b.coffre), B, 'Dupont')
    expect(r.status).toBe(500)
    expect(b.etat.ligne).toEqual(etranger)
    expect(b.etat.archives).toEqual([]); expect(b.etat.majs).toEqual([])
    const c = fauxCoffre({ chiffre: '%%% pas du base64 %%%', titulaire: null })
    expect((await actionEnregistrer(ctx(c.coffre), B, 'Dupont')).status).toBe(500)
  })

  it('enregistrer : l’IBAN a changé entre la lecture et l’écriture → 409, celui de l’autre onglet reste', async () => {
    const autre = await ligne(C, 'Autre')
    const x = fauxCoffre(await ligne(A), { entreTemps: () => { x.etat.ligne = autre } })
    const r = await actionEnregistrer(ctx(x.coffre), B, 'Dupont')
    expect(r).toEqual({ status: 409, body: { error: IBAN_CHANGE } })
    expect(x.etat.ligne).toEqual(autre)
    expect(await lireArchive(x.etat.archives[0]!)).toBe(A)   // A reste archivé : sans tort
    expect(x.etat.majs).toEqual([]); expect(x.etat.journal).toEqual([])
    // aucun IBAN lu, mais une ligne apparaît avant l'ajout : pas d'écrasement non plus
    const y = fauxCoffre(null, { entreTemps: () => { y.etat.ligne = autre } })
    expect(await actionEnregistrer(ctx(y.coffre), B, 'Dupont')).toEqual({ status: 409, body: { error: IBAN_CHANGE } })
    expect(y.etat.ligne).toEqual(autre)
    const z = fauxCoffre(null, { echec: { ecrire: true } })
    expect((await actionEnregistrer(ctx(z.coffre), B, 'Dupont')).status).toBe(502)
    expect(z.etat.majs).toEqual([])
  })

  it('retirer : archive puis suppression de la ligne lue, iban_retire_at posé, journal avec la fin seulement', async () => {
    const { etat, coffre } = fauxCoffre(await ligne(A, 'Dupont'))
    const r = await actionRetirer(ctx(coffre))
    expect(r).toEqual({ status: 200, body: { ok: true } })
    expect(etat.ligne).toBeNull()
    expect(etat.appels.indexOf('archiver')).toBeLessThan(etat.appels.indexOf('supprimer'))
    expect(await lireArchive(etat.archives[0]!)).toBe(A)
    expect(etat.majs).toEqual([{ iban_retire_at: '2026-12-17T10:00:00.000Z' }])
    expect(etat.journal).toEqual([{ action: 'cadeau_iban_retire', details: { fin: '0189', archive: etat.archives[0]!.id } }])
    sansIbanComplet(r, etat)
  })

  it('retirer : un IBAN enregistré entre-temps n’est pas supprimé → 409, iban_retire_at NON posé', async () => {
    const nouveau = await ligne(B, 'Dupont')
    const x = fauxCoffre(await ligne(A), { entreTemps: () => { x.etat.ligne = nouveau } })
    const r = await actionRetirer(ctx(x.coffre))
    expect(r).toEqual({ status: 409, body: { error: IBAN_CHANGE } })
    expect(x.etat.ligne).toEqual(nouveau)
    expect(x.etat.majs).toEqual([])
    expect(x.etat.journal).toEqual([])
    sansIbanComplet(r, x.etat)
  })

  it('retirer : archivage impossible → 502 sans suppression ; suppression en échec → 502 ; rien en place → 404', async () => {
    const depart = await ligne(A)
    const a = fauxCoffre(depart, { echec: { archiver: true } })
    expect((await actionRetirer(ctx(a.coffre))).status).toBe(502)
    expect(a.etat.ligne).toEqual(depart); expect(a.etat.appels).not.toContain('supprimer')
    const b = fauxCoffre(depart, { echec: { ecrire: true } })
    expect((await actionRetirer(ctx(b.coffre))).status).toBe(502)
    expect(b.etat.majs).toEqual([])
    expect(await actionRetirer(ctx(fauxCoffre(null).coffre))).toEqual({ status: 404, body: { error: SANS_IBAN } })
    expect((await actionRetirer(ctx(fauxCoffre(null).coffre, '2026-12-01T00:00:00Z'))).body.error).toMatch(/déjà retiré/)
  })

  it('lire : seule action qui rend l’IBAN complet, et seulement si la lecture est journalisée', async () => {
    const ok = fauxCoffre(await ligne(A, 'Dupont'))
    expect(await actionLire(ctx(ok.coffre))).toEqual({ status: 200, body: { iban: A, titulaire: 'Dupont' } })
    expect(ok.etat.journal).toEqual([{ action: 'cadeau_iban_lu', details: { fin: '0189' } }])
    const ko = fauxCoffre(await ligne(A), { echec: { journal: true } })
    const r = await actionLire(ctx(ko.coffre))
    expect(r.status).toBe(502)
    expect(JSON.stringify(r)).not.toContain(A)
  })

  it('filtre PostgREST de la ligne lue : chiffré base64 encodé', () => {
    expect(filtreLigne(AV, 'ab+/c==')).toBe(`avantage_id=eq.${AV}&chiffre=eq.ab%2B%2Fc%3D%3D`)
  })

  it('lignes touchées par un PATCH / DELETE « return=representation »', async () => {
    expect(await lignesTouchees(new Response('[{"avantage_id":"x"}]'))).toBe('ok')
    expect(await lignesTouchees(new Response('[]'))).toBe('change')
    expect(await lignesTouchees(new Response('{"message":"x"}', { status: 500 }))).toBe('erreur')
    expect(await lignesTouchees(new Response('pas du json'))).toBe('erreur')
  })
})
