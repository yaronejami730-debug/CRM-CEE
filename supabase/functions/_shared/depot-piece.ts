// Dépôt d'une pièce du client PAR LE BUREAU (23/11/2026) : quand le client n'a pas envoyé son avis d’impôt, son attestation ou ses photos,
// l'équipe les ajoute elle-même (CRM : fonction secure-docs ; lien /saisie : fonction saisie-dossier). La pièce est rangée EXACTEMENT comme
// si le client l'avait envoyée par son lien (mêmes tables, même chiffrement, même lecture automatique) : elle compte donc comme reçue partout.
import { ALG, encryptBytes, looksLikeJpeg, looksLikePdf, sha256, type KeyRing } from './crypto.ts'
import { buildRequest, bytesToBase64, parseResponse } from '../client-portal/extract.ts'
import { pieceDuSlot, verifierVehicule } from './verif-vehicule.ts'

export const SLOTS_DEPOT = ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite', 'cl_bris_1', 'cl_bris_2', 'cl_bris_3'] as const
export type SlotDepot = (typeof SLOTS_DEPOT)[number]
export const MAX_DEPOT = 8 * 1024 * 1024
export const estSlotDepot = (s: string | null | undefined): s is SlotDepot => (SLOTS_DEPOT as readonly string[]).includes(s ?? '')
const SENSIBLE = (s: string) => s === 'cl_carte_grise' || s === 'cl_memo_assurance' || s === 'cl_identite'

export type Depot = { ok: true } | { ok: false; status: number; error: string }

/** Contrôle du fichier avant tout stockage. Renvoie l'erreur à afficher, ou null si le fichier convient. */
export function controleDepot(slot: string, type: string, bytes: Uint8Array): { status: number; error: string } | null {
  if (!estSlotDepot(slot)) return { status: 400, error: 'Pièce inconnue.' }
  const pdf = type.startsWith('application/pdf'), jpeg = type.startsWith('image/jpeg')
  if (!pdf && !jpeg) return { status: 415, error: 'Format refusé : une photo ou un PDF.' }
  if (bytes.length === 0) return { status: 400, error: 'Fichier vide.' }
  if (bytes.length > MAX_DEPOT) return { status: 413, error: 'Fichier trop volumineux (8 Mo maximum).' }
  if (pdf && !SENSIBLE(slot)) return { status: 400, error: 'Pour cette pièce, il faut une photo.' }
  if (pdf ? !looksLikePdf(bytes) : !looksLikeJpeg(bytes)) return { status: 415, error: pdf ? 'Le fichier doit être un PDF.' : 'Format de photo non pris en charge.' }
  return null
}

/** Message de la base (limites, dossier clôturé) → phrase pour l'équipe */
export function erreurDepot(detail: string): string {
  if (/clôturé/i.test(detail)) return 'Dossier clôturé : on ne peut plus y ajouter de pièce.'
  if (/Trop de (documents|photos)|Limite de photos/i.test(detail)) return 'Il y a déjà 4 fichiers pour cette pièce : supprimez-en un avant d’en ajouter.'
  return 'Enregistrement impossible. Réessayez.'
}

interface Ctx { url: string; H: Record<string, string>; ring: KeyRing | null }

/** Range la pièce (chiffrée pour l’avis d’impôt et l'attestation, telle quelle pour les photos du vitrage) et l'inscrit au dossier. */
export async function deposerPiece(c: Ctx, dossierId: string, slot: string, type: string, bytes: Uint8Array): Promise<Depot> {
  const bad = controleDepot(slot, type, bytes)
  if (bad) return { ok: false, ...bad }
  const { url, H } = c
  const rpc = async (fn: string, args: Record<string, unknown>) => {
    const r = await fetch(`${url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: H, body: JSON.stringify(args) })
    if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { message?: string }).message ?? '')
  }
  const id = crypto.randomUUID(), empreinte = await sha256(bytes)
  let bucket: string, path: string, corps: Uint8Array, enregistrer: () => Promise<void>
  if (SENSIBLE(slot)) {
    if (!c.ring) return { ok: false, status: 503, error: 'Service non configuré.' }
    const mime = type.startsWith('application/pdf') ? 'application/pdf' : 'image/jpeg'
    bucket = 'client-docs'; path = `${dossierId}/${id}.bin`; corps = await encryptBytes(c.ring, bytes, id)
    enregistrer = () => rpc('portal_register_doc', { p_dossier: dossierId, p_id: id, p_slot: slot, p_sha: empreinte, p_size: bytes.length, p_mime: mime, p_enc: ALG })
  } else {
    bucket = 'photos'; path = `${dossierId}/${id}/original.jpg`; corps = bytes
    enregistrer = () => rpc('portal_register_photo', { p_dossier: dossierId, p_id: id, p_slot: slot, p_sha: empreinte, p_ua: 'bureau', p_meta: null })
  }
  const objet = `${url}/storage/v1/object/${bucket}/${path}`
  const up = await fetch(objet, { method: 'POST', headers: { ...H, 'Content-Type': bucket === 'photos' ? 'image/jpeg' : 'application/octet-stream', 'x-upsert': 'false' }, body: new Uint8Array(corps).buffer as ArrayBuffer })
  if (!up.ok) return { ok: false, status: 502, error: 'Envoi impossible. Réessayez.' }
  try { await enregistrer() } catch (e) {
    await fetch(objet, { method: 'DELETE', headers: H }).catch(() => undefined)
    return { ok: false, status: 409, error: erreurDepot((e as Error).message) }
  }
  await rpc('portal_auto_advance', { p_dossier: dossierId }).catch(() => undefined)
  return { ok: true }
}

/** Lecture automatique de l’avis d’impôt / de l'attestation (IA) : ne remplit que les champs VIDES du dossier. Ne lève jamais d'erreur. */
export async function lirePieceDeposee(c: Ctx, cle: string, modele: string, dossierId: string, slot: string, type: string, bytes: Uint8Array): Promise<void> {
  if (!cle || !SENSIBLE(slot) || slot === 'cl_identite') return
  const { url, H } = c
  try {
    const hit = await fetch(`${url}/rest/v1/rpc/portal_hit`, { method: 'POST', headers: H, body: JSON.stringify({ p_bucket: `ai-staff:${dossierId}`, p_limit: 20, p_window_s: 3600 }) })
    if (hit.ok && (await hit.json()) === false) return
    const o = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { Authorization: `Bearer ${cle}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequest(modele || 'gpt-6.1-terra', type.startsWith('application/pdf') ? 'application/pdf' : 'image/jpeg', bytesToBase64(bytes))) })
    if (!o.ok) { console.log(JSON.stringify({ erreur: 'depot-lecture', status: o.status })); return }
    const data = parseResponse(await o.json())
    if (!data) return
    await fetch(`${url}/rest/v1/rpc/portal_apply_extraction`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: dossierId, p_data: data }) })
    { const piece = pieceDuSlot(slot); if (piece) await verifierVehicule(url, H, dossierId, piece, data) }   // 15/12/2026 : plaque avis d’impôt ↔ assurance
    await fetch(`${url}/rest/v1/rpc/portal_auto_advance`, { method: 'POST', headers: H, body: JSON.stringify({ p_dossier: dossierId }) })
  } catch { console.log(JSON.stringify({ erreur: 'depot-lecture' })) }
}

/** Corps binaire d'une requête, plafonné (refuse sans tout lire quand la taille annoncée dépasse) */
export async function lireCorps(req: Request): Promise<Uint8Array | null> {
  if (Number(req.headers.get('content-length') ?? '0') > MAX_DEPOT) return null
  const b = new Uint8Array(await req.arrayBuffer())
  return b.length > MAX_DEPOT ? null : b
}
