import { createHash } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// Aucun appel réseau : le client Supabase, les documents du dossier et le lecteur intégré sont remplacés.
const etat = vi.hoisted(() => ({ appels: [] as string[], lignes: [] as Record<string, unknown>[], insertErreur: null as unknown, tables: {} as Record<string, Record<string, unknown>[]> }))
vi.mock('../supabase', () => ({
  supabase: {
    storage: { from: (b: string) => ({
      upload: async (path: string, _blob: Blob, o: { contentType: string; upsert: boolean }) => { etat.appels.push(`upload ${b} ${path} ${o.contentType} upsert=${o.upsert}`); return { error: null } },
      remove: async (paths: string[]) => { etat.appels.push(`remove ${b} ${paths.join(',')}`); return { error: null } },
    }) },
    from: (t: string) => ({
      insert: (row: Record<string, unknown>) => ({ select: () => ({ single: async () => {
        etat.appels.push(`insert ${t}`); etat.lignes.push(row)
        return etat.insertErreur ? { data: null, error: etat.insertErreur } : { data: { ...row, created_at: '2026-12-16T20:00:00Z' }, error: null }
      } }) }),
      // 17/12/2026 : lecture paginée de la page Cadeaux (listerTout) : select → order → order → range
      select: (cols: string) => {
        etat.appels.push(`select ${t} ${cols}`)
        const q = { order: () => q, range: async (de: number, a: number) => ({ data: (etat.tables[t] ?? []).slice(de, a + 1), error: null }) }
        return q
      },
    }),
  },
}))
vi.mock('../documents/docService', () => ({ uploadReceivedDoc: vi.fn(), deleteDoc: vi.fn() }))
vi.mock('../lib/docViewer', () => ({ openViewer: vi.fn() }))

import { REGLAGES_CADEAUX_DEFAUT, type AvantageRow, type ReglagesCadeaux } from './types'
import {
  avecHistoriqueConditions, cheminPiece, COLS_PIECES_LISTE, controlePiece, deposerPiece, extensionPiece, fichierAttestationAssurance, FORMAT_REFUSE, formatImage,
  listerTout, messageErreur, mimePiece, nomAttestationAssurance, nomFichier, retirerPreuve,
} from './service'

const AV = '0f8fad5b-d9cb-469f-a165-70867728950e', DOS = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
const avantage: AvantageRow = { id: AV, dossier_id: DOS, dossier_numero: 'D-26-0001', client_nom: 'Dupont', saisie: {}, iban_fin: null, iban_retire_at: null, created_at: '', updated_at: '' }

describe('type et extension du fichier', () => {
  it('cinq types acceptés, alias ramenés, type vide déduit du nom', () => {
    expect(mimePiece('application/pdf')).toBe('application/pdf')
    expect(mimePiece('image/jpg')).toBe('image/jpeg')
    expect(mimePiece('IMAGE/JPEG; charset=binary')).toBe('image/jpeg')
    expect(mimePiece('image/heif')).toBe('image/heic')
    expect(mimePiece('', 'IMG_0001.HEIC')).toBe('image/heic')
    expect(mimePiece('', 'capture.jpeg')).toBe('image/jpeg')
    expect(mimePiece('', 'sans-extension')).toBeNull()
    expect(mimePiece('image/gif', 'x.png')).toBeNull()        // un type annoncé et refusé l'emporte sur le nom
    expect(mimePiece('application/zip', 'x.pdf')).toBeNull()
  })
  it('extension selon le type ; autre type : erreur claire', () => {
    expect(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic'].map(extensionPiece)).toEqual(['pdf', 'jpg', 'png', 'webp', 'heic'])
    expect(() => extensionPiece('image/gif')).toThrow(FORMAT_REFUSE)
  })
  it('chemin canonique (accepté par la contrainte SQL 169)', () => {
    const c = cheminPiece(AV, DOS, 'pdf')
    expect(c).toBe(`${AV}/${DOS}.pdf`)
    expect(c).toMatch(/^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(pdf|jpg|png|webp|heic)$/)
  })
  it('contrôle : format, vide, 20 Mo', () => {
    expect(controlePiece({ size: 10 }, null)).toBe(FORMAT_REFUSE)
    expect(controlePiece({ size: 0 }, 'application/pdf')).toBe('Fichier vide.')
    expect(controlePiece({ size: 20 * 1024 * 1024 + 1 }, 'application/pdf')).toMatch(/20 Mo/)
    expect(controlePiece({ size: 20 * 1024 * 1024 }, 'image/png')).toBeNull()
  })
})

describe('noms', () => {
  it('copie jointe au dossier assurance', () => {
    expect(nomAttestationAssurance(2)).toBe('Attestation de remise d\'un avantage commercial (v2)')
    expect(fichierAttestationAssurance(2)).toBe('Attestation de remise d\'un avantage commercial (v2).pdf')
  })
  it('nom de fichier téléchargé : extension ajoutée une seule fois, caractères interdits retirés', () => {
    expect(nomFichier('Facture du cadeau', 'a/b.pdf')).toBe('Facture du cadeau.pdf')
    expect(nomFichier('facture.PDF', 'a/b.pdf')).toBe('facture.PDF')
    expect(nomFichier('photo.jpeg', 'a/b.jpg')).toBe('photo.jpeg')
    expect(nomFichier('Dossier D/26:01 "x"', 'a/b.png')).toBe('Dossier D 26 01 x.png')
    expect(nomFichier('  ', 'a/b.webp')).toBe('piece.webp')
    expect(nomFichier('..caché', 'a/b.pdf')).toBe('caché.pdf')
  })
})

describe('image de signature de la société', () => {
  it('PNG ou JPEG reconnus à leurs premiers octets', () => {
    expect(formatImage(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]))).toBe('image/png')
    expect(formatImage(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg')
    expect(formatImage(new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0, 0, 0, 0]))).toBeNull()   // GIF
    expect(formatImage(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]))).toBeNull()                     // PDF
  })
})

describe('historique des conditions de l’offre', () => {
  const R = (o: Partial<ReglagesCadeaux>): ReglagesCadeaux => ({ ...REGLAGES_CADEAUX_DEFAUT, ...o })
  const LE = new Date('2026-12-16T20:00:00Z')
  it('première version : une entrée datée', () => {
    const r = avecHistoriqueConditions(R({}), R({ conditionsVersion: '1', conditionsDate: '2026-12-01', conditionsUrl: 'https://x.fr/offre' }), LE)
    expect(r.conditionsHistorique).toEqual([{ version: '1', date: '2026-12-01', url: 'https://x.fr/offre', enregistreLe: '2026-12-16T20:00:00.000Z' }])
  })
  it('version ou date changée : ajoutée ; rien de changé : rien ajouté ; l’historique de la base n’est jamais effacé par l’écran', () => {
    const base = R({ conditionsVersion: '1', conditionsDate: '2026-12-01', conditionsHistorique: [{ version: '1', date: '2026-12-01', url: '', enregistreLe: 'a' }] })
    expect(avecHistoriqueConditions(base, R({ ...base, signataireNom: 'J. Martin', conditionsHistorique: [] }), LE).conditionsHistorique).toEqual(base.conditionsHistorique)
    const d = avecHistoriqueConditions(base, R({ ...base, conditionsDate: '2026-12-15' }), LE).conditionsHistorique!
    expect(d.map((x) => [x.version, x.date])).toEqual([['1', '2026-12-01'], ['1', '2026-12-15']])
    const v = avecHistoriqueConditions(base, R({ ...base, conditionsVersion: '2' }), LE).conditionsHistorique!
    expect(v.map((x) => x.version)).toEqual(['1', '2'])
  })
  it('version déjà en vigueur sans historique : elle entre d’abord ; conditions vidées : rien d’ajouté', () => {
    const base = R({ conditionsVersion: '1', conditionsDate: '2026-11-01', conditionsUrl: 'https://x.fr/v1' })
    const h = avecHistoriqueConditions(base, R({ conditionsVersion: '2', conditionsDate: '2026-12-01' }), LE).conditionsHistorique!
    expect(h).toEqual([{ version: '1', date: '2026-11-01', url: 'https://x.fr/v1', enregistreLe: '' }, { version: '2', date: '2026-12-01', url: '', enregistreLe: LE.toISOString() }])
    const vide = avecHistoriqueConditions(R({ ...base, conditionsHistorique: [h[0]!] }), R({}), LE).conditionsHistorique!
    expect(vide).toEqual([h[0]])
  })
  it('50 entrées au plus', () => {
    const plein = Array.from({ length: 50 }, (_, i) => ({ version: String(i), date: '', url: '', enregistreLe: '' }))
    const r = avecHistoriqueConditions(R({ conditionsVersion: '49', conditionsHistorique: plein }), R({ conditionsVersion: '50' }), LE).conditionsHistorique!
    expect(r).toHaveLength(50)
    expect(r[49]!.version).toBe('50')
    expect(r[0]!.version).toBe('1')
  })
})

describe('messages d’erreur', () => {
  it('en français, sans détail technique', () => {
    expect(messageErreur({ message: 'Dossier clôturé' }, 'x')).toBe('Dépôt refusé : dossier clôturé.')
    expect(messageErreur({ message: 'new row violates row-level security policy for table "cadeau_pieces"' }, 'x')).toMatch(/administrateur/)
    expect(messageErreur({ code: '23505', message: 'duplicate key value' }, 'x')).toMatch(/existe déjà/)
    expect(messageErreur({ message: 'Limite atteinte pour ce dossier (docs)' }, 'x')).toMatch(/limite/)
    expect(messageErreur({ code: '23514', message: 'new row for relation "cadeau_pieces" violates check constraint "cadeau_pieces_chk"' }, 'x')).toMatch(/trop long/)
    expect(messageErreur(new TypeError('Failed to fetch'), 'x')).toMatch(/connexion/)
    expect(messageErreur({ message: 'quelque chose d’inattendu' }, 'Réessayez.')).toBe('Réessayez.')
    expect(messageErreur(null, 'Réessayez.')).toBe('Réessayez.')
  })
})

describe('dépôt d’une pièce (client Supabase simulé)', () => {
  beforeEach(() => { etat.appels.length = 0; etat.lignes.length = 0; etat.insertErreur = null })
  const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37])
  it('fichier au chemin canonique, puis la ligne (empreinte, taille, version)', async () => {
    const p = await deposerPiece({ avantage, kind: 'attestation', fichier: new Blob([pdf], { type: 'application/pdf' }), nom: 'Attestation v3', version: 3, empreinte: 'e' })
    const l = etat.lignes[0]!
    expect(etat.appels).toEqual([`upload cadeaux ${l.path} application/pdf upsert=false`, 'insert cadeau_pieces'])
    expect(l).toMatchObject({ avantage_id: AV, dossier_id: DOS, kind: 'attestation', version: 3, label: 'Attestation v3', mime: 'application/pdf', size: pdf.length, empreinte: 'e',
      sha256: createHash('sha256').update(pdf).digest('hex') })
    expect(l.path).toBe(`${AV}/${l.id}.pdf`)
    expect(p.id).toBe(l.id)
  })
  it('preuve : jamais de version ni d’instantané ; nom vide → nom du type ; nom tronqué à 200', async () => {
    await deposerPiece({ avantage, kind: 'capture', fichier: new Blob([new Uint8Array([0xff, 0xd8, 0xff])], { type: 'image/jpg' }), nom: '  ', version: 4, empreinte: 'e' })
    expect(etat.lignes[0]).toMatchObject({ kind: 'capture', version: null, empreinte: null, instantane: null, mime: 'image/jpeg', label: 'Capture d’un message du client' })
    expect(String(etat.lignes[0]!.path)).toMatch(/\.jpg$/)
    await deposerPiece({ avantage, kind: 'facture_achat', fichier: new Blob([pdf], { type: 'application/pdf' }), nom: 'x'.repeat(300) })
    expect(String(etat.lignes[1]!.label)).toHaveLength(200)
  })
  it('ligne refusée : le fichier déposé est retiré', async () => {
    etat.insertErreur = { message: 'new row violates row-level security policy' }
    await expect(deposerPiece({ avantage, kind: 'capture', fichier: new Blob([pdf], { type: 'application/pdf' }), nom: 'x' })).rejects.toThrow(/administrateur/)
    const path = etat.lignes[0]!.path
    expect(etat.appels).toEqual([`upload cadeaux ${path} application/pdf upsert=false`, 'insert cadeau_pieces', `remove cadeaux ${path}`])
  })
  it('refus avant tout envoi : format, taille', async () => {
    await expect(deposerPiece({ avantage, kind: 'capture', fichier: new Blob([pdf], { type: 'image/gif' }), nom: 'x.gif' })).rejects.toThrow(FORMAT_REFUSE)
    await expect(deposerPiece({ avantage, kind: 'capture', fichier: new Blob([], { type: 'image/png' }), nom: 'x' })).rejects.toThrow('Fichier vide.')
    expect(etat.appels).toEqual([])
  })
  it('une attestation ne se retire pas', async () => {
    await expect(retirerPreuve({ kind: 'attestation' } as never)).rejects.toThrow(/jamais supprimée/)
    expect(etat.appels).toEqual([])
  })
})

describe('17/12/2026 : listerTout (page Cadeaux) lit la saisie imprimée de chaque attestation', () => {
  beforeEach(() => { etat.appels.length = 0; etat.tables = {} })
  it('sélection : instantane->saisie seulement (alias « imprime »), jamais tout l’instantané', () => {
    const cols = COLS_PIECES_LISTE.split(',')
    expect(cols).toContain('imprime:instantane->saisie')
    expect(cols).not.toContain('instantane')
    expect(cols).not.toContain('empreinte')
  })
  it('pièces rendues avec `imprime` (null pour une preuve), instantane / empreinte / created_by à null', async () => {
    etat.tables = {
      cadeau_avantages: [{ ...avantage, saisie: { type: 'objet', valeur: 129 } }],
      cadeau_pieces: [
        { id: 'p1', avantage_id: AV, kind: 'attestation', version: 1, imprime: { type: 'cheque', valeur: 50, dateRemise: '2026-12-10' } },
        { id: 'p2', avantage_id: AV, kind: 'signature', version: null, imprime: null },
        { id: 'p3', avantage_id: AV, kind: 'capture', version: null },
      ],
    }
    const r = await listerTout()
    expect(etat.appels).toContain(`select cadeau_pieces ${COLS_PIECES_LISTE}`)
    expect(r.avantages).toHaveLength(1)
    expect(r.pieces.map((p) => [p.id, p.imprime])).toEqual([['p1', { type: 'cheque', valeur: 50, dateRemise: '2026-12-10' }], ['p2', null], ['p3', null]])
    expect(r.pieces.every((p) => p.instantane === null && p.empreinte === null && p.created_by === null)).toBe(true)
  })
  it('plus de 1 000 pièces : pages suivantes lues', async () => {
    etat.tables = { cadeau_avantages: [], cadeau_pieces: Array.from({ length: 1001 }, (_, i) => ({ id: `p${i}`, avantage_id: AV, kind: 'capture', version: null })) }
    const r = await listerTout()
    expect(r.pieces).toHaveLength(1001)
  })
})
