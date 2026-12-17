/** 16/12/2026 (demande du propriétaire) : exports de la page « Cadeaux » pour le comptable, sur l'exercice affiché.
 *  - csvCadeaux : tableau CSV pour Excel (séparateur « ; », BOM UTF-8, montants « 30,00 », dates JJ/MM/AAAA, champs échappés) ;
 *  - zipPacks : un ZIP avec un pack comptable par avantage (facture du dossier + dernière attestation + preuves, un seul PDF),
 *    rangé par mois : « 2026-12/N123-Jean Dupont.pdf ». Une pièce illisible n'arrête pas le ZIP : elle est signalée et sautée.
 *  Le PDF et la lecture des fichiers (pdf-lib, Supabase) ne sont chargés qu'au moment du ZIP (import à la demande).
 *  17/12/2026 (relecture) : le CSV ne contient que les avantages attestés, avec les valeurs de leur dernière attestation (lignesSuivi) ;
 *  un pack sans facture du dossier est produit quand même, mais signalé (« facture du dossier absente du pack »). */
import { zipSync } from 'fflate'
import { nomType, TEXTE_PASTILLE } from './attestation'
import { nomPiece, type PieceRow } from './types'
import type { PiecePack } from './packComptable'
import { cleMois, estAttestee, libelleMois, type LigneSuivi } from './suivi'

// ---------- CSV ----------
export const COLONNES_CSV = ['Mois', 'Dossier', 'Client', 'Type', 'Valeur TTC', 'Date de remise', 'Preuve'] as const

/** 30 → « 30,00 » (sans séparateur de milliers : Excel le lit comme un nombre) ; vide si pas de valeur */
export const montantCsv = (n: number | null | undefined) => (n == null || !Number.isFinite(n) ? '' : (Math.round(n * 100) / 100).toFixed(2).replace('.', ','))
/** « 2026-12-16 » → « 16/12/2026 » ; vide sinon */
export const dateCsv = (j: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(j); return m ? `${m[3]}/${m[2]}/${m[1]}` : '' }
/** Champ texte : une formule (=, +, -, @ en tête) est neutralisée par une apostrophe (le tableur ne l'exécute pas) ;
 *  point-virgule, guillemet ou retour à la ligne → entre guillemets, guillemets doublés. */
export function champCsv(v: string): string {
  let s = String(v ?? '')
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** Texte du fichier CSV (BOM compris), une ligne par avantage, dans l'ordre donné.
 *  17/12/2026 : un avantage sans attestation (cadeau seulement prévu) n'est pas exporté. */
export function csvCadeaux(lignes: LigneSuivi[]): string {
  const rangs = lignes.filter(estAttestee).map((l) => [
    champCsv(libelleMois(cleMois(l.dateRemise))), champCsv(l.dossierNumero ?? ''), champCsv(l.client), champCsv(nomType(l.type)),
    montantCsv(l.valeur), dateCsv(l.dateRemise), champCsv(TEXTE_PASTILLE[l.pastille]),
  ].join(';'))
  return '﻿' + [COLONNES_CSV.join(';'), ...rangs].join('\r\n') + '\r\n'
}

// ---------- ZIP des packs comptables ----------
/** Outils du pack (injectés dans les tests ; sinon chargés à la demande depuis packComptable.ts et service.ts) */
export interface OutilsPack {
  lire: (p: PieceRow) => Promise<Uint8Array>
  fabriquer: (o: { titre: string; pieces: PiecePack[]; versJpeg?: (octets: Uint8Array, mime: string) => Promise<Uint8Array | null> }) => Promise<Uint8Array>
  ordre: (pieces: PieceRow[]) => PieceRow[]
  versJpeg?: (octets: Uint8Array, mime: string) => Promise<Uint8Array | null>
}
async function outilsParDefaut(): Promise<OutilsPack> {
  const [pack, service] = await Promise.all([import('./packComptable'), import('./service')])
  return { lire: (p) => service.lireFichier(p), fabriquer: (o) => pack.fabriquerPack(o), ordre: (l) => pack.ordrePack(l), versJpeg: (o, m) => pack.imageVersJpeg(o, m) }
}

/** Nom de fichier sûr partout (Windows, macOS, ZIP) : ni / \ : * ? " < > |, ni caractère de contrôle, ni point en tête */
export function nomPropre(s: string, defaut: string): string {
  // eslint-disable-next-line no-control-regex
  const n = String(s ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 80).trim()
  return n || defaut
}
/** « 2026-12/N123-Jean Dupont.pdf » (« Sans date/… » si la date de remise manque) */
export const cheminPack = (l: Pick<LigneSuivi, 'dateRemise' | 'dossierNumero' | 'client'>) =>
  `${cleMois(l.dateRemise)}/${nomPropre(l.dossierNumero ?? '', 'sans numéro')}-${nomPropre(l.client, 'client')}.pdf`

const libellePiece = (p: PieceRow) => (p.kind === 'attestation' ? `Attestation (version ${p.version ?? 1})` : p.label?.trim() || nomPiece(p.kind))
const nomLigne = (l: LigneSuivi) => `Dossier ${l.dossierNumero ?? 'sans numéro'}${l.client ? ` (${l.client})` : ''}`
const raison = (e: unknown) => (e instanceof Error && e.message ? e.message : 'erreur inconnue')

export interface ResultatZip {
  zip: Uint8Array
  /** nombre de packs mis dans le ZIP */
  packs: number
  /** avantages sans aucune pièce (pas de pack) */
  sansPiece: string[]
  /** pièces ou packs illisibles, sautés ; 17/12/2026 : packs sans facture du dossier (produits quand même) */
  erreurs: string[]
}

/** ZIP d'un pack comptable par avantage. `onProgres(fait, total)` après chaque avantage. */
export async function zipPacks(lignes: LigneSuivi[], pieces: PieceRow[], o: { onProgres?: (fait: number, total: number) => void; outils?: OutilsPack } = {}): Promise<ResultatZip> {
  const outils = o.outils ?? await outilsParDefaut()
  const fichiers: Record<string, Uint8Array> = {}
  const erreurs: string[] = [], sansPiece: string[] = []
  let packs = 0
  o.onProgres?.(0, lignes.length)
  for (let i = 0; i < lignes.length; i++) {
    const l = lignes[i]!
    try {
      const ps = outils.ordre(pieces.filter((p) => p.avantage_id === l.avantageId))
      if (!ps.length) { sansPiece.push(nomLigne(l)); continue }
      // 17/12/2026 : le pack comptable doit contenir la facture du dossier (déposée dans le bloc, type facture_dossier) ; sans elle,
      // le pack est fait quand même et le manque est signalé
      if (!ps.some((p) => p.kind === 'facture_dossier')) erreurs.push(`${nomLigne(l)} : facture du dossier absente du pack`)
      const contenu: PiecePack[] = []
      for (const p of ps) {
        try { contenu.push({ nom: libellePiece(p), mime: p.mime, octets: await outils.lire(p) }) }
        catch (e) { erreurs.push(`${nomLigne(l)} : ${libellePiece(p)} illisible (${raison(e)})`) }
      }
      if (!contenu.length) { erreurs.push(`${nomLigne(l)} : aucune pièce lisible, pack non créé`); continue }
      const pdf = await outils.fabriquer({ titre: `Pack comptable – dossier n° ${l.dossierNumero ?? '?'} – ${l.client || 'client'}`, pieces: contenu, versJpeg: outils.versJpeg })
      // deux avantages au même nom dans le même mois : « … (2).pdf »
      let chemin = cheminPack(l)
      for (let k = 2; fichiers[chemin]; k++) chemin = cheminPack(l).replace(/\.pdf$/, ` (${k}).pdf`)
      fichiers[chemin] = pdf
      packs++
    } catch (e) {
      erreurs.push(`${nomLigne(l)} : pack impossible (${raison(e)})`)
    } finally {
      o.onProgres?.(i + 1, lignes.length)
    }
  }
  // PDF déjà compressés : pas de recompression (plus rapide, même taille)
  return { zip: zipSync(fichiers, { level: 0 }), packs, sansPiece, erreurs }
}
