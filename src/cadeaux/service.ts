/** 16/12/2026 (propriétaire, SQL 169) : accès aux données de l'attestation de remise d'un avantage commercial (CRM, administrateur seulement).
 *  - cadeau_avantages : une ligne par dossier (saisie du bloc Cadeau, numéro du dossier et nom du client recopiés) ;
 *  - cadeau_pieces : versions de l'attestation (jamais modifiées ni supprimées) et preuves de remise, fichiers dans le bucket privé « cadeaux »,
 *    chemin `<avantage_id>/<piece_id>.<ext>` ;
 *  - « Joindre au dossier assurance » : copie de la dernière attestation dans les documents du dossier (type attestation_avantage) ;
 *  - IBAN : fonction Edge cadeau-iban (chiffré côté serveur). Ce module ne garde jamais l'IBAN complet : il le passe et le rend, c'est tout.
 *  Rien de sensible dans la console. Les historiques du dossier (audit_log) sont écrits par la base (déclencheur SQL 169). */
import { supabase } from '../supabase'
import { sha256Hex } from '../lib/hash'
import { uuid } from '../lib/uuid'
import { openViewer } from '../lib/docViewer'
import { deleteDoc, uploadReceivedDoc, type DocKind, type DocRow } from '../documents/docService'
import type { SaisieAvantage } from './attestation'
import { ibanCompact, ibanValide } from './iban'
import { lireReglagesCadeaux, nomPiece, type AvantageRow, type Instantane, type KindPiece, type PieceRow, type ReglagesCadeaux } from './types'

const BUCKET = 'cadeaux'
/** Limite du bucket « cadeaux » et de la colonne size (SQL 169) */
export const MAX_PIECE = 20 * 1024 * 1024
export const MAX_SIGNATURE_SOCIETE = 2 * 1024 * 1024
export const CHEMIN_SIGNATURE_SOCIETE = 'reglages/signature-societe.png'
/** Type de la copie jointe au dossier assurance (ajouté à DocKind et à la contrainte SQL 169) */
const KIND_ASSURANCE = 'attestation_avantage' as DocKind

// ---------- Fonctions pures (testées dans service.test.ts) ----------

/** Types acceptés dans le bucket « cadeaux » et leur extension (la contrainte SQL n'accepte que ces cinq) */
export const EXTENSIONS: Record<string, 'pdf' | 'jpg' | 'png' | 'webp' | 'heic'> = {
  'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/heic': 'heic',
}
const PAR_EXTENSION: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heic' }
const ALIAS: Record<string, string> = { 'image/jpg': 'image/jpeg', 'image/pjpeg': 'image/jpeg', 'image/heif': 'image/heic', 'image/x-png': 'image/png' }
export const FORMAT_REFUSE = 'Format refusé : PDF, JPEG, PNG, WebP ou HEIC uniquement.'

/** Type du fichier ramené à l'un des cinq acceptés ; type vide (certains navigateurs pour le HEIC) → déduit de l'extension du nom. null = refusé. */
export function mimePiece(type: string, nom = ''): string | null {
  const t = (type ?? '').toLowerCase().split(';')[0]!.trim()
  const m = ALIAS[t] ?? t
  if (EXTENSIONS[m]) return m
  if (m) return null
  const ext = (nom.split('.').pop() ?? '').toLowerCase()
  return nom.includes('.') ? PAR_EXTENSION[ext] ?? null : null
}
/** Extension du fichier stocké selon son type (erreur claire si le type n'est pas accepté) */
export function extensionPiece(mime: string): 'pdf' | 'jpg' | 'png' | 'webp' | 'heic' {
  const e = EXTENSIONS[mime]
  if (!e) throw new Error(FORMAT_REFUSE)
  return e
}
/** Chemin dans le bucket « cadeaux » : `<avantage_id>/<piece_id>.<ext>` (forme imposée par la contrainte SQL) */
export const cheminPiece = (avantageId: string, pieceId: string, ext: string) => `${avantageId}/${pieceId}.${ext}`

/** Contrôle d'un fichier de pièce : message, ou null s'il convient */
export function controlePiece(f: { size: number }, mime: string | null): string | null {
  if (!mime) return FORMAT_REFUSE
  if (f.size <= 0) return 'Fichier vide.'
  if (f.size > MAX_PIECE) return 'Fichier trop volumineux (20 Mo maximum).'
  return null
}

/** Libellé de la copie jointe au dossier assurance (et nom du fichier PDF) */
export const nomAttestationAssurance = (version: number) => `Attestation de remise d'un avantage commercial (v${version})`
export const fichierAttestationAssurance = (version: number) => `${nomAttestationAssurance(version)}.pdf`

/** Nom de fichier propre pour un téléchargement : caractères interdits retirés, extension du fichier stocké ajoutée si elle manque */
export function nomFichier(nom: string, path: string): string {
  const ext = (path.split('.').pop() ?? '').toLowerCase()
  // eslint-disable-next-line no-control-regex
  let n = String(nom ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, '').slice(0, 150).trim()
  if (!n) n = 'piece'
  const a = n.toLowerCase()
  const deja = a.endsWith(`.${ext}`) || (ext === 'jpg' && a.endsWith('.jpeg'))
  return deja || !ext ? n : `${n}.${ext}`
}

/** Image de signature de la société : PNG ou JPEG reconnus à leurs premiers octets (le type annoncé par le navigateur peut manquer) */
export function formatImage(o: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (o.length > 8 && o[0] === 0x89 && o[1] === 0x50 && o[2] === 0x4e && o[3] === 0x47) return 'image/png'
  if (o.length > 3 && o[0] === 0xff && o[1] === 0xd8 && o[2] === 0xff) return 'image/jpeg'
  return null
}

type Entree = NonNullable<ReglagesCadeaux['conditionsHistorique']>[number]
/** Réglages à écrire : l'historique des conditions de l'offre est celui de la BASE (jamais effacé par l'écran), complété d'une entrée
 *  quand la version ou la date des conditions change. Si l'historique est vide et qu'une version était déjà en vigueur, elle y entre d'abord. */
export function avecHistoriqueConditions(avant: ReglagesCadeaux, apres: ReglagesCadeaux, maintenant = new Date()): ReglagesCadeaux {
  const h: Entree[] = [...(avant.conditionsHistorique ?? [])]
  const change = apres.conditionsVersion !== avant.conditionsVersion || apres.conditionsDate !== avant.conditionsDate
  if (change) {
    if (!h.length && avant.conditionsVersion) h.push({ version: avant.conditionsVersion, date: avant.conditionsDate, url: avant.conditionsUrl, enregistreLe: '' })
    if (apres.conditionsVersion || apres.conditionsDate) h.push({ version: apres.conditionsVersion, date: apres.conditionsDate, url: apres.conditionsUrl, enregistreLe: maintenant.toISOString() })
  }
  return { ...apres, conditionsHistorique: h.slice(-50) }
}

/** Message d'erreur en français, sans détail technique (ni rien de saisi) */
export function messageErreur(e: unknown, defaut: string): string {
  const o = (e && typeof e === 'object' ? e : {}) as { message?: unknown; code?: unknown; statusCode?: unknown }
  const m = typeof o.message === 'string' ? o.message : ''
  const code = String(o.code ?? o.statusCode ?? '')
  if (/Dossier clôturé/i.test(m)) return 'Dépôt refusé : dossier clôturé.'
  if (/Limite atteinte/i.test(m)) return 'Dépôt refusé : ce dossier a atteint sa limite de documents (60).'
  if (/jamais supprimée|Pièce comptable/i.test(m)) return 'Une attestation n’est jamais modifiée ni supprimée : générez une nouvelle version.'
  if (code === '42501' || code === '403' || /row-level security|permission denied|Unauthorized|not authorized/i.test(m)) return 'Accès refusé : réservé à l’administrateur.'
  if (code === '23505' || /duplicate|already exists/i.test(m)) return 'Cette pièce existe déjà : rechargez la page.'
  if (code === '23514' || /violates check constraint/i.test(m)) return 'Données refusées : un champ est trop long ou mal formé.'
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) return 'Pas de connexion : réessayez.'
  return defaut
}
const echec = (e: unknown, defaut: string) => new Error(messageErreur(e, defaut))

// ---------- Avantage du dossier ----------

const COLS_AVANTAGE = 'id,dossier_id,dossier_numero,client_nom,saisie,iban_fin,iban_retire_at,created_at,updated_at'

export async function chargerAvantage(dossierId: string): Promise<{ avantage: AvantageRow | null; pieces: PieceRow[] }> {
  const { data, error } = await supabase.from('cadeau_avantages').select(COLS_AVANTAGE).eq('dossier_id', dossierId).maybeSingle()
  if (error) throw echec(error, 'Cadeau du dossier illisible. Réessayez.')
  if (!data) return { avantage: null, pieces: [] }
  const p = await supabase.from('cadeau_pieces').select('*').eq('avantage_id', (data as AvantageRow).id).order('created_at', { ascending: true })
  if (p.error) throw echec(p.error, 'Pièces du cadeau illisibles. Réessayez.')
  return { avantage: data as AvantageRow, pieces: (p.data ?? []) as PieceRow[] }
}

/** Enregistre la saisie du bloc (une ligne par dossier). L'IBAN complet n'y est jamais : seulement ses 4 derniers caractères. */
export async function enregistrerSaisie(o: { dossierId: string; dossierNumero: string | null; clientNom: string; saisie: SaisieAvantage }): Promise<AvantageRow> {
  const ligne = { dossier_id: o.dossierId, dossier_numero: (o.dossierNumero ?? '').trim().slice(0, 40) || null, client_nom: (o.clientNom ?? '').trim().slice(0, 200) || null, saisie: o.saisie }
  const { data, error } = await supabase.from('cadeau_avantages').upsert(ligne, { onConflict: 'dossier_id' }).select(COLS_AVANTAGE).single()
  if (error || !data) throw echec(error, 'Cadeau non enregistré. Réessayez.')
  return data as AvantageRow
}

// ---------- Pièces (attestation et preuves) ----------

/** Dépose une pièce : fichier dans le bucket « cadeaux », puis la ligne ; si la ligne est refusée, le fichier est retiré.
 *  Attestation : `version` (sinon la suivante est prise), `empreinte` et `instantane` sont gardés avec elle. */
export async function deposerPiece(o: { avantage: AvantageRow; kind: KindPiece; fichier: Blob; nom: string; version?: number; empreinte?: string; instantane?: Instantane }): Promise<PieceRow> {
  const mime = mimePiece(o.fichier.type, o.nom)
  const bad = controlePiece(o.fichier, mime)
  if (bad) throw new Error(bad)
  const ext = extensionPiece(mime!)
  let version: number | null = null
  if (o.kind === 'attestation') {
    if (o.version != null) {
      if (!Number.isInteger(o.version) || o.version < 1) throw new Error('Version de l’attestation invalide.')
      version = o.version
    } else {
      const { data, error } = await supabase.from('cadeau_pieces').select('version').eq('avantage_id', o.avantage.id).eq('kind', 'attestation')
        .order('version', { ascending: false }).limit(1)
      if (error) throw echec(error, 'Versions de l’attestation illisibles. Réessayez.')
      version = (((data ?? [])[0] as { version: number | null } | undefined)?.version ?? 0) + 1
    }
  }
  const id = uuid(), path = cheminPiece(o.avantage.id, id, ext)
  const blob = o.fichier.type === mime ? o.fichier : new Blob([o.fichier], { type: mime! })
  const sha256 = await sha256Hex(blob)
  const up = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: mime!, upsert: false })
  if (up.error) throw echec(up.error, 'Envoi du fichier impossible. Réessayez.')
  const label = (o.nom ?? '').trim().slice(0, 200).trim() || nomPiece(o.kind)
  const { data, error } = await supabase.from('cadeau_pieces').insert({
    id, avantage_id: o.avantage.id, dossier_id: o.avantage.dossier_id, kind: o.kind, version, label, path, sha256, mime, size: blob.size,
    empreinte: o.kind === 'attestation' ? o.empreinte?.slice(0, 4000) ?? null : null, instantane: o.kind === 'attestation' ? o.instantane ?? null : null,
  }).select('*').single()
  if (error || !data) {
    await supabase.storage.from(BUCKET).remove([path]).catch(() => undefined)
    if (error?.code === '23505' && o.kind === 'attestation') throw new Error('Une autre version vient d’être enregistrée : rechargez la page.')
    throw echec(error, 'Pièce non enregistrée. Réessayez.')
  }
  return data as PieceRow
}

/** Retire une preuve (jamais une attestation) : la ligne d'abord, puis son fichier */
export async function retirerPreuve(p: PieceRow): Promise<void> {
  if (p.kind === 'attestation') throw new Error('Une attestation n’est jamais supprimée : générez une nouvelle version.')
  const { data, error } = await supabase.from('cadeau_pieces').delete().eq('id', p.id).select('id')
  if (error) throw echec(error, 'Preuve non retirée. Réessayez.')
  if (!data?.length) throw new Error('Preuve déjà retirée ou suppression refusée : rechargez la page.')
  await supabase.storage.from(BUCKET).remove([p.path]).catch(() => undefined)
}

/** Octets d'une pièce (aperçu, pack comptable, copie au dossier assurance) */
export async function lireFichier(p: Pick<PieceRow, 'path' | 'mime'>): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from(BUCKET).download(p.path)
  if (error || !data) throw echec(error, 'Fichier indisponible.')
  return new Uint8Array(await data.arrayBuffer())
}

/** Aperçu dans le lecteur intégré (boutons « Nouvel onglet » et « Télécharger » compris) */
export async function ouvrirPiece(p: PieceRow): Promise<void> {
  openViewer({
    title: p.kind === 'attestation' ? `Attestation (version ${p.version ?? 1})` : p.label || nomPiece(p.kind),
    sousTitre: `Ajoutée le ${new Date(p.created_at).toLocaleString('fr-FR', { timeZone: 'Europe/Paris', dateStyle: 'medium', timeStyle: 'short' })}`,
    load: async () => {
      const o = await lireFichier(p)
      return { url: URL.createObjectURL(new Blob([o as BlobPart], { type: p.mime })), mime: p.mime, filename: nomFichier(p.label, p.path) }
    },
  })
}

/** Téléchargement par le navigateur */
export async function telechargerPiece(p: PieceRow, nom: string): Promise<void> {
  const o = await lireFichier(p)
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob([o as BlobPart], { type: p.mime }))
  a.download = nomFichier(nom || p.label, p.path)
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

// ---------- Dossier assurance ----------

/** Copie de l'attestation dans les documents du dossier (type attestation_avantage) ; la pièce garde le lien (joint_document_id).
 *  Cette copie suit les règles des documents du dossier (export assureur, purge à 12 mois) ; l'original reste dans « cadeaux ». */
export async function joindreAssurance(p: PieceRow): Promise<PieceRow> {
  if (p.kind !== 'attestation' || !p.version) throw new Error('Seule une attestation peut être jointe au dossier assurance.')
  if (!p.dossier_id) throw new Error('Le dossier n’existe plus : rien à joindre.')
  if (p.joint_document_id) throw new Error('Cette attestation est déjà jointe au dossier assurance.')
  if (p.mime !== 'application/pdf') throw new Error('Seule une attestation PDF peut être jointe.')
  const octets = await lireFichier(p)
  const fichier = new File([octets as BlobPart], fichierAttestationAssurance(p.version), { type: 'application/pdf' })
  let docId: string
  try {
    docId = await uploadReceivedDoc({ dossierId: p.dossier_id, file: fichier, kind: KIND_ASSURANCE, source: 'autre', name: nomAttestationAssurance(p.version) })
  } catch (e) {
    throw echec(e, 'Copie au dossier assurance refusée (dossier clôturé ou droits insuffisants).')
  }
  // seulement si personne ne l'a jointe entre-temps (sinon la copie faite ici est retirée)
  const { data, error } = await supabase.from('cadeau_pieces').update({ joint_document_id: docId }).eq('id', p.id).is('joint_document_id', null).select('*')
  if (error || !data?.length) {
    await deleteDoc({ id: docId, path: `${p.dossier_id}/${docId}.pdf`, bucket: 'dossier-docs', enc: null }).catch(() => undefined)
    throw error ? echec(error, 'Copie annulée : réessayez.') : new Error('Cette attestation vient d’être jointe depuis un autre écran : rechargez la page.')
  }
  return data[0] as PieceRow
}

/** Retire la copie du dossier assurance (document supprimé), puis efface le lien */
export async function retirerAssurance(p: PieceRow): Promise<PieceRow> {
  if (!p.joint_document_id) throw new Error('Cette attestation n’est pas jointe au dossier assurance.')
  const { data: d, error } = await supabase.from('dossier_documents').select('id,path,bucket,enc').eq('id', p.joint_document_id).maybeSingle()
  if (error) throw echec(error, 'Document du dossier illisible. Réessayez.')
  if (d) {
    try { await deleteDoc(d as Pick<DocRow, 'id' | 'path' | 'bucket' | 'enc'>) } catch (e) { throw echec(e, 'Copie non retirée du dossier assurance. Réessayez.') }
  }   // déjà supprimée à la main depuis l'onglet Documents : il ne reste que le lien à effacer
  const r = await supabase.from('cadeau_pieces').update({ joint_document_id: null }).eq('id', p.id).select('*').single()
  if (r.error || !r.data) throw echec(r.error, 'Copie retirée, mais l’attestation n’a pas été mise à jour : rechargez la page.')
  return r.data as PieceRow
}

// ---------- Réglages (app_settings « cadeaux », administrateur seulement) ----------

export async function lireReglagesCadeauxBase(): Promise<ReglagesCadeaux> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', 'cadeaux').maybeSingle()
  if (error) throw echec(error, 'Réglages des cadeaux illisibles. Réessayez.')
  return lireReglagesCadeaux(data?.value)
}

/** Enregistre les réglages ; l'historique des conditions de l'offre est tenu ici (jamais effacé) */
export async function enregistrerReglagesCadeaux(r: ReglagesCadeaux): Promise<void> {
  const avant = await lireReglagesCadeauxBase()
  const value = lireReglagesCadeaux(avecHistoriqueConditions(avant, lireReglagesCadeaux(r)))
  const { error } = await supabase.from('app_settings').upsert({ key: 'cadeaux', value })
  if (error) throw echec(error, 'Réglages non enregistrés. Réessayez.')
}

// ---------- Signature + cachet de la société (image facultative imprimée sur l'attestation) ----------

/** Octets de l'image (PNG ou JPEG, même nom de fichier dans les deux cas), ou null s'il n'y en a pas */
export async function lireSignatureSociete(): Promise<Uint8Array | null> {
  const [dossier, nom] = CHEMIN_SIGNATURE_SOCIETE.split('/') as [string, string]
  const l = await supabase.storage.from(BUCKET).list(dossier, { search: nom, limit: 10 })
  if (l.error) throw echec(l.error, 'Signature de la société illisible. Réessayez.')
  if (!(l.data ?? []).some((f) => f.name === nom)) return null
  const { data, error } = await supabase.storage.from(BUCKET).download(CHEMIN_SIGNATURE_SOCIETE)
  if (error || !data) throw echec(error, 'Signature de la société illisible. Réessayez.')
  return new Uint8Array(await data.arrayBuffer())
}

/** Remplace l'image (pas de droit de modification sur le stockage : l'ancienne est retirée, puis la nouvelle déposée).
 *  Même chemin à chaque fois : jamais mise en cache par le navigateur (cacheControl 0), sinon l'ancienne image resterait imprimée. */
export async function deposerSignatureSociete(f: Blob): Promise<void> {
  if (f.size <= 0) throw new Error('Fichier vide.')
  if (f.size > MAX_SIGNATURE_SOCIETE) throw new Error('Image trop lourde (2 Mo maximum).')
  const octets = new Uint8Array(await f.arrayBuffer())
  const mime = formatImage(octets)
  if (!mime) throw new Error('Image refusée : PNG ou JPEG uniquement.')
  const rm = await supabase.storage.from(BUCKET).remove([CHEMIN_SIGNATURE_SOCIETE])
  if (rm.error) throw echec(rm.error, 'Ancienne image non retirée. Réessayez.')
  const up = await supabase.storage.from(BUCKET).upload(CHEMIN_SIGNATURE_SOCIETE, new Blob([octets as BlobPart], { type: mime }), { contentType: mime, upsert: false, cacheControl: '0' })
  if (up.error) throw echec(up.error, 'Image non enregistrée. Réessayez.')
}

export async function retirerSignatureSociete(): Promise<void> {
  const { error } = await supabase.storage.from(BUCKET).remove([CHEMIN_SIGNATURE_SOCIETE])
  if (error) throw echec(error, 'Image non retirée. Réessayez.')
}

// ---------- IBAN (fonction cadeau-iban) ----------

async function appelIban<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke('cadeau-iban', { body })
  if (error) {
    const corps = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null
    throw new Error(corps?.error || 'Service IBAN indisponible. Réessayez.')
  }
  return data as T
}

/** Chiffré et rangé côté serveur ; seuls les 4 derniers caractères reviennent */
export async function ibanEnregistrer(dossierId: string, iban: string, titulaire: string): Promise<{ ibanFin: string }> {
  if (!ibanValide(iban)) throw new Error('IBAN invalide : vérifiez-le (clé de contrôle fausse ou longueur incorrecte).')
  if (!titulaire.trim()) throw new Error('Titulaire du compte manquant.')
  const r = await appelIban<{ ibanFin?: string }>({ action: 'enregistrer', dossier: dossierId, iban: ibanCompact(iban), titulaire: titulaire.trim() })
  if (!r?.ibanFin) throw new Error('IBAN non enregistré. Réessayez.')
  return { ibanFin: r.ibanFin }
}

/** IBAN complet, pour faire le virement (lecture journalisée côté serveur). À afficher, jamais à garder. */
export async function ibanLire(dossierId: string): Promise<{ iban: string; titulaire: string | null }> {
  const r = await appelIban<{ iban?: string; titulaire?: string | null }>({ action: 'lire', dossier: dossierId })
  if (!r?.iban) throw new Error('IBAN indisponible.')
  return { iban: r.iban, titulaire: r.titulaire ?? null }
}

/** Virement fait : IBAN retiré de la base active et archivé (10 ans) */
export async function ibanRetirer(dossierId: string): Promise<void> {
  await appelIban<{ ok?: boolean }>({ action: 'retirer', dossier: dossierId })
}

// ---------- Page Cadeaux ----------

const PAGE = 1000
async function toutes<T>(table: string, cols: string): Promise<T[]> {
  const out: T[] = []
  for (let de = 0; ; de += PAGE) {
    const { data, error } = await supabase.from(table).select(cols).order('created_at', { ascending: true }).order('id', { ascending: true }).range(de, de + PAGE - 1)
    if (error) throw echec(error, 'Liste des cadeaux illisible. Réessayez.')
    out.push(...((data ?? []) as T[]))
    if (!data || data.length < PAGE) return out
  }
}

/** 17/12/2026 : pièce lue par listerTout. `imprime` = saisie IMPRIMÉE sur cette version de l'attestation (instantane->saisie, jsonb brut,
 *  relu par lireSaisie dans suivi.ts) ; null pour une preuve. La page Cadeaux compte et exporte ce qui a été attesté, pas la saisie en cours
 *  (qui peut avoir changé depuis, par exemple quand la marge change le cadeau). */
export type PieceListee = PieceRow & { imprime: unknown; signe?: unknown }
/** 17/12/2026 : colonnes des pièces de la page Cadeaux. Jamais tout l'instantané (lourd) : seulement sa saisie, petit objet. */
export const COLS_PIECES_LISTE = 'id,avantage_id,dossier_id,kind,version,label,path,sha256,mime,size,joint_document_id,created_at,imprime:instantane->saisie,signe:instantane->signatureClient'

/** Tous les avantages et toutes les pièces (page Cadeaux, export CSV, ZIP des packs).
 *  Pour alléger, les pièces sont lues SANS instantane, empreinte ni created_by (rendus à null) : chargerAvantage les donne pour un dossier.
 *  17/12/2026 : chaque attestation vient avec la saisie qu'elle imprime (`imprime`), pour compter et exporter ce qui a été attesté. */
export async function listerTout(): Promise<{ avantages: AvantageRow[]; pieces: PieceListee[] }> {
  const [avantages, pieces] = await Promise.all([
    toutes<AvantageRow>('cadeau_avantages', COLS_AVANTAGE),
    toutes<Omit<PieceListee, 'instantane' | 'empreinte' | 'created_by'>>('cadeau_pieces', COLS_PIECES_LISTE),
  ])
  return { avantages, pieces: pieces.map((p) => ({ ...p, imprime: p.imprime ?? null, signe: p.signe ?? null, instantane: null, empreinte: null, created_by: null })) }
}
