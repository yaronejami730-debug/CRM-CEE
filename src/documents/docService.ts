import { supabase } from '../supabase'
import { qSettings } from '../offline/queries'
import { sha256Hex } from '../lib/hash'
import { uuid } from '../lib/uuid'
import { EMPTY_SOCIETE, type Societe } from './societe'
import { deleteSecureDoc, openSecureDoc } from '../lib/secureDocs'
import { openViewer } from '../lib/docViewer'

export type DocKind = 'cession' | 'ordre' | 'devis' | 'facture' | 'attestation_garantie' | 'accord' | 'preuve_notif' | 'rapport_calibrage' | 'echange' | 'autre'
  | 'ordre_reparation' | 'signe_electroniquement' | 'pv_livraison' | 'attestation_client' | 'carte_grise_client'
  // 10/12/2026 (SQL 152) : les deux rubriques lues par l'IA : devis / facture / OR Réseau Glace, facture / BL fournisseur (VSF, Distri Pare-Brise)
  | 'devis_reseauglace' | 'facture_fournisseur'
  // 16/12/2026 (propriétaire, SQL 169) : copie de l'attestation de remise d'un avantage commercial, créée SEULEMENT par le bouton
  // « Joindre au dossier assurance » de l'onglet Marge (administrateur). Jamais déposée à la main : absente de RECEIVED_KINDS.
  // L'original et ses versions restent hors de dossier_documents (tables cadeau_*, bucket « cadeaux », conservés 10 ans).
  | 'attestation_avantage' | 'identite_client'
export const KIND_LABEL: Record<DocKind, string> = {
  cession: 'Cession de créance', ordre: 'Ordre de réparation', devis: 'Devis ventilé', facture: 'Facture',
  attestation_garantie: 'Attestation de garantie', accord: 'Accord de prise en charge', preuve_notif: 'Preuve de notification',
  rapport_calibrage: 'Rapport de calibrage', echange: 'Échange avec l’assureur', autre: 'Autre',
  ordre_reparation: 'Ordre de réparation (reçu)', signe_electroniquement: 'Document signé électroniquement', pv_livraison: 'PV de livraison',
  attestation_client: 'Taxe foncière (reçue du client)', carte_grise_client: 'Avis d’impôt (reçu du client)',
  devis_reseauglace: 'Devis / Facture — Ordre de réparation (Réseau Glace)', facture_fournisseur: 'Facture / Bon de livraison fournisseur',
  attestation_avantage: 'Attestation d’avantage commercial', identite_client: 'Carte d’identité (reçue du client)',
}
// Documents reçus de RéseauGlass / GlassConnect, déposés par l'interne (le générateur de documents n'existe plus)
export const RECEIVED_KINDS: { kind: DocKind; label: string }[] = [
  { kind: 'devis', label: 'Devis' }, { kind: 'facture', label: 'Facture' }, { kind: 'ordre_reparation', label: 'Ordre de réparation' },
  { kind: 'cession', label: 'Cession de créance' }, { kind: 'signe_electroniquement', label: 'Document signé électroniquement' },
  { kind: 'pv_livraison', label: 'PV de livraison' }, { kind: 'autre', label: 'Autre' },
]
export type DocSource = 'reseauglass' | 'glassconnect' | 'autre'
export const SOURCES: { key: DocSource; label: string }[] = [
  { key: 'reseauglass', label: 'RéseauGlass' }, { key: 'glassconnect', label: 'GlassConnect' }, { key: 'autre', label: 'Autre' },
]
export const SOURCE_LABEL: Record<string, string> = Object.fromEntries(SOURCES.map((x) => [x.key, x.label]))
export const kindLabel = (k: DocKind) => RECEIVED_KINDS.find((x) => x.kind === k)?.label ?? KIND_LABEL[k] ?? k

export const MAX_DOC_BYTES = 20 * 1024 * 1024   // limite du stockage (migration 13)
const MIME: Record<string, string> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic' }
const extOf = (name: string) => (name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '')
/** Refuse tout ce qui n'est pas PDF ou image, ou dépasse 20 Mo. Renvoie un message, ou null si le fichier convient. */
export function checkDocFile(f: { name: string; size: number }): string | null {
  if (!MIME[extOf(f.name)]) return 'Format refusé : PDF, JPEG, PNG, WebP ou HEIC uniquement.'
  if (f.size <= 0) return 'Fichier vide.'
  if (f.size > MAX_DOC_BYTES) return 'Fichier trop volumineux (20 Mo maximum).'
  return null
}

export interface DocRow {
  id: string; dossier_id: string; kind: DocKind; label: string; path: string; sha256: string | null; mime: string; size: number | null
  /** Origine du document reçu : reseauglass | glassconnect | autre (interne, jamais montré au client) */ source?: string | null
  signed: boolean; signer_name: string | null; signed_at: string | null; numero: string | null
  lat: number | null; lng: number | null; accuracy: number | null; created_by: string | null; created_at: string
  /** Où est le fichier (client-docs = pièces client chiffrées) et avec quel algorithme (null = en clair) */ bucket?: string; enc?: string | null
  /** 10/12/2026 (SQL 152) : lecture par l'IA (devis Réseau Glace, facture fournisseur), voir src/marge/lecture-documents.ts */ lecture_ia?: unknown; lecture_ia_le?: string | null
}

/** 10/12/2026 : « Lire avec l'IA » (fonction document-lecture, CRM seulement, au clic). Renvoie la lecture, ou un message simple. */
export async function lireDocumentIA(id: string): Promise<{ ok: true; lecture: unknown; enregistre: boolean; message?: string } | { ok: false; message: string }> {
  const { data, error } = await supabase.functions.invoke('document-lecture', { body: { document: id } })
  if (error) {
    const corps = await (error as { context?: Response }).context?.json?.().catch(() => null) as { error?: string } | null
    return { ok: false, message: corps?.error ?? 'Lecture impossible. Réessayez.' }
  }
  const j = data as { ok: boolean; lecture?: unknown; enregistre?: boolean; message?: string }
  return j.ok ? { ok: true, lecture: j.lecture, enregistre: j.enregistre !== false, message: j.message } : { ok: false, message: j.message ?? 'Document illisible : contrôlez-le à la main.' }
}

/** 10/12/2026 : correction humaine de la lecture (rattachement d'une ligne, « J'ai contrôlé »), par la fonction SQL de la migration 152 */
export async function enregistrerLecture(id: string, lecture: unknown) {
  const { error } = await supabase.rpc('document_lecture_enregistrer', { p_doc: id, p_lecture: lecture })
  if (error) throw error
}

export async function getSettings() {
  let m: Record<string, unknown> = {}
  try { m = Object.fromEntries((await qSettings()).map((r) => [r.key, r.value])) } catch { /* hors ligne sans cache : valeurs par défaut */ }
  return { societe: { ...EMPTY_SOCIETE, ...(m.societe as Partial<Societe> | undefined) } as Societe }
}

/** Dépôt d'un document reçu (en ligne : travail de bureau). Empreinte SHA-256 calculée ici ; auteur et date imposés par le serveur. */
export async function uploadReceivedDoc(o: { dossierId: string; file: File; kind: DocKind; source: DocSource; name: string }) {
  const bad = checkDocFile(o.file)
  if (bad) throw new Error(bad)
  const ext = extOf(o.file.name), id = uuid(), path = `${o.dossierId}/${id}.${ext}`
  const blob = o.file.type === MIME[ext] ? o.file : new Blob([o.file], { type: MIME[ext] })
  const up = await supabase.storage.from('dossier-docs').upload(path, blob, { contentType: MIME[ext], upsert: false })
  if (up.error) throw up.error
  const { error } = await supabase.from('dossier_documents').insert({
    id, dossier_id: o.dossierId, kind: o.kind, source: o.source, label: o.name.trim().slice(0, 200) || o.file.name.slice(0, 200),
    path, sha256: await sha256Hex(blob), mime: MIME[ext], size: blob.size })
  if (error) { await supabase.storage.from('dossier-docs').remove([path]); throw error }
  return id
}

/** Suppression par l'interne (hors facture émise, que la base refuse). La ligne d'abord : si la base refuse, le fichier reste. */
export async function deleteDoc(d: Pick<DocRow, 'id' | 'path' | 'bucket' | 'enc'>) {
  if (d.enc || d.bucket === 'client-docs') return deleteSecureDoc(d.id)   // fichier chiffré + ligne, par la fonction (super administrateur)
  const { data, error } = await supabase.from('dossier_documents').delete().eq('id', d.id).select('id')
  if (error) throw error
  if (!data?.length) throw new Error('Suppression refusée.')
  await supabase.storage.from('dossier-docs').remove([d.path])
}

/** Ouvre un document dans le lecteur intégré : URL signée pour les documents en clair, déchiffrement (secure-docs) pour les pièces client. */
export function openDoc(d: Pick<DocRow, 'id' | 'path' | 'enc' | 'mime' | 'label'>) {
  if (d.enc) return openSecureDoc(d.id, d.label)
  openViewer({ title: d.label, load: async () => {
    const { data, error } = await supabase.storage.from('dossier-docs').download(d.path)
    if (error || !data) throw new Error('Document indisponible.')
    return { url: URL.createObjectURL(data), mime: d.mime || data.type, filename: `${d.label}.${d.path.split('.').pop()}` }
  } })
}
