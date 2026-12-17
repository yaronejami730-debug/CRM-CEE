import { supabase } from '../supabase'
import { openViewer } from './docViewer'

// Documents chiffrés du client (avis d’impôt, attestation) : servis déchiffrés par la fonction Edge secure-docs, avec la session de l'interne.
// Jamais d'URL signée directe : le bucket client-docs ne contient que des fichiers chiffrés, illisibles sans la clé des fonctions.
const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/secure-docs`

async function call(action: 'view' | 'raw' | 'proof' | 'delete' | 'purge_dossier', id: string): Promise<Response> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Non connecté.')
  const r = await fetch(FN, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action, id }), cache: 'no-store' })
  if (!r.ok) { const e = (await r.json().catch(() => ({}))) as { error?: string }; throw new Error(e.error ?? 'Document indisponible.') }
  return r
}

/** URL locale (blob) du document déchiffré, à révoquer par l'appelant quand elle ne sert plus. */
// 15/12/2026 : un document déchiffré une seule fois par session (aperçu et visionneuse partagent le même fichier),
// avec un second essai : un échec ponctuel de la fonction laissait l'aperçu vide « une fois sur deux ».
const DECHIFFRES = new Map<string, Promise<Blob>>()
function lireDoc(id: string): Promise<Blob> {
  let p = DECHIFFRES.get(id)
  if (!p) {
    p = (async () => {
      try { return await (await call('view', id)).blob() }
      catch { await new Promise((r) => setTimeout(r, 800)); return await (await call('view', id)).blob() }
    })()
    p.catch(() => DECHIFFRES.delete(id))
    DECHIFFRES.set(id, p)
  }
  return p
}
/** Le document déchiffré (pour l'ajouter à un ZIP, par exemple). */
export const secureDocBlob = (id: string): Promise<Blob> => lireDoc(id)
export async function secureDocObjectUrl(id: string): Promise<string> {
  return URL.createObjectURL(await lireDoc(id))
}
/** Ouvre une pièce chiffrée dans le lecteur intégré (déchiffrée à la volée par secure-docs). */
export function openSecureDoc(id: string, title = 'Document'): void {
  openViewer({ title, load: async () => { const b = await lireDoc(id); return { url: URL.createObjectURL(b), mime: b.type, filename: `${title}.${b.type.includes('pdf') ? 'pdf' : 'jpg'}` } } })
}
/** Le fichier tel qu'il est stocké (chiffré), pour le télécharger et constater qu'il est illisible. Super administrateur. */
export async function downloadRawStored(id: string): Promise<void> {
  const url = URL.createObjectURL(await (await call('raw', id)).blob())
  const a = document.createElement('a'); a.href = url; a.download = `${id}.bin`; a.click()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
/** Le bureau ajoute lui-même une pièce du client (avis d’impôt, attestation, photo du vitrage) : rangée comme si le client l'avait envoyée. */
export async function deposerPieceBureau(dossierId: string, slot: string, fichier: Blob): Promise<void> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Non connecté.')
  const r = await fetch(`${FN}?depot=${encodeURIComponent(slot)}&dossier=${encodeURIComponent(dossierId)}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': fichier.type }, body: fichier, cache: 'no-store' })
  if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Envoi impossible. Réessaie.')
}
/** Supprime une pièce chiffrée (fichier + ligne). Réservé au super administrateur. */
export async function deleteSecureDoc(id: string): Promise<void> { await call('delete', id) }
/** Supprime tous les fichiers chiffrés d'un dossier (avant sa suppression RGPD). Réservé au super administrateur. */
export async function purgeSecureDocs(dossierId: string): Promise<number> { return ((await (await call('purge_dossier', dossierId)).json()) as { supprimes: number }).supprimes }
export interface EncryptionProof {
  document: string; bucket: string; chemin: string; taille_stockee: number; taille_declaree: number | null; algorithme: string | null; format_reconnu: string
  entete_hex: string; signature_jpeg: boolean; signature_pdf: boolean; empreinte_sha256_stockee: string; empreinte_sha256_en_clair: string | null; cle: string
  identifiant_cle: number | null; dechiffrement: 'ok' | 'echec'; empreinte_en_clair_verifiee: boolean | null
}
export async function encryptionProof(id: string): Promise<EncryptionProof> {
  return (await call('proof', id)).json() as Promise<EncryptionProof>
}
