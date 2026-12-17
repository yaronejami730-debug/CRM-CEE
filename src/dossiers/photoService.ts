import { supabase } from '../supabase'
import type { PhotoQualite } from '../contracts'
import { sha256Hex } from '../lib/hash'
import { uuid } from '../lib/uuid'
import { enqueue, nextSeq } from '../offline/outbox'
import { requestTimestampToken } from '../lib/timestamp'
import type { Dossier } from './types'
import { SERVER_PHASE, type PhotoStep } from './photoSteps'
import type { Captured } from './capture'

export interface PhotoRow {
  id: string; dossier_id: string; step_key: string; step_label: string; user_id: string | null; plaque: string; numero: string
  path_original: string; path_stamped: string; path_calibreur: string | null; sha256: string; width: number | null; height: number | null
  device_time: string; server_time: string; lat: number | null; lng: number | null; accuracy: number | null; has_exif: boolean
  // métadonnées de preuve (lot 0) ; user_id est null pour une photo déposée par le client
  user_agent?: string | null; gps_indisponible?: boolean; origine?: 'technicien' | 'client' | 'admin' | 'calibreur'
  phase?: 'avant' | 'pendant' | 'apres' | 'client' | 'documents' | 'calibrage' | null; checklist_item?: string | null
  gps_source?: 'navigateur' | 'exif' | null; capture_mode?: 'camera' | 'galerie' | null   // supabase/23_checklist_tech.sql
  qualite?: PhotoQualite | null   // contrôles qualité faits sur le téléphone du client (supabase/41)
}

// Empreinte SHA-256 calculée sur le fichier ORIGINAL dès la capture. Tout passe par la file d'attente locale
// (IndexedDB) : envoi immédiat si réseau, sinon différé, avec l'heure de capture d'origine.
export async function enqueuePhoto(d: Dossier, step: PhotoStep, c: Captured, meta: { checklistItem?: string; phase?: string } = {}): Promise<string> {
  const sha = await sha256Hex(c.blob)
  let tsa: string | null = null
  try { tsa = await requestTimestampToken(sha) } catch { tsa = null }
  const id = uuid()
  await enqueue({
    type: 'photo', id, seq: nextSeq(), dossierId: d.id, attempts: 0, blob: c.blob, sha256: sha,
    stepKey: step.key, stepLabel: step.label, stepN: step.n || undefined, deviceTime: c.deviceTime.toISOString(), fix: c.fix,
    hasExif: c.hasExif, plaque: d.plaque || 'SANS PLAQUE', numero: d.numero, tsa,   // photos.plaque est NOT NULL (comme le SQL du portail)
    // preuve : appareil, origine du GPS (navigateur, sinon EXIF), mode de capture, phase et élément de checklist liés
    userAgent: navigator.userAgent.slice(0, 300), gpsSource: c.fix ? c.fixSource ?? 'navigateur' : null, captureMode: c.captureMode ?? 'camera',
    phase: meta.phase ?? SERVER_PHASE[step.phase], checklistItem: meta.checklistItem })
  return id
}

// 15/12/2026 (lenteur des aperçus) : une URL signée par fichier, gardée 50 min. Avant, chaque relecture (toutes les 15 s)
// signait de nouvelles URL : le navigateur ne reconnaissait plus l'image et retéléchargeait toutes les photos en pleine taille.
const SIGNEES = new Map<string, { url: string; fin: number }>()
export async function signedUrls(paths: string[]) {
  const out: Record<string, string> = {}
  const now = Date.now(), manquants: string[] = []
  for (const p of new Set(paths.filter(Boolean))) { const c = SIGNEES.get(p); if (c && c.fin > now) out[p] = c.url; else manquants.push(p) }
  if (!manquants.length || !navigator.onLine) return out
  for (let essai = 0; essai < 2; essai++) {   // un échec réseau ponctuel ne doit pas laisser les aperçus vides
    const reste = manquants.filter((p) => !out[p])
    if (!reste.length) break
    const { data } = await supabase.storage.from('photos').createSignedUrls(reste, 3600).catch(() => ({ data: null }))
    for (const x of data ?? []) if (x.path && x.signedUrl) { out[x.path] = x.signedUrl; SIGNEES.set(x.path, { url: x.signedUrl, fin: Date.now() + 50 * 60_000 }) }
    if (essai === 0 && manquants.some((p) => !out[p])) await new Promise((r) => setTimeout(r, 600))
  }
  return out
}

/** 15/12/2026 (latence, audit des aperçus) : MINIATURE réduite par Supabase (400 px, qualité 60) pour les grilles ; l'original reste
 *  pour l'agrandissement. Si la réduction d'image n'est pas disponible, l'image <img> retombe sur l'original (voir srcRepli). */
const VIGNETTES = new Map<string, { url: string; fin: number }>()
export async function signedThumbs(paths: string[], largeur = 400) {
  const out: Record<string, string> = {}
  if (!navigator.onLine) return out
  await Promise.all([...new Set(paths.filter(Boolean))].map(async (p) => {
    const c = VIGNETTES.get(p); if (c && c.fin > Date.now()) { out[p] = c.url; return }
    const { data } = await supabase.storage.from('photos').createSignedUrl(p, 3600, { transform: { width: largeur, height: largeur, resize: 'contain', quality: 60 } }).catch(() => ({ data: null }))
    if (data?.signedUrl) { out[p] = data.signedUrl; VIGNETTES.set(p, { url: data.signedUrl, fin: Date.now() + 50 * 60_000 }) }
  }))
  return out
}
/** onError d'une miniature : bascule une seule fois sur l'image d'origine */
export const srcRepli = (original: string | undefined) => (e: { currentTarget: HTMLImageElement }) => { const i = e.currentTarget; if (original && i.dataset.repli !== '1') { i.dataset.repli = '1'; i.src = original } }

export async function verifyHash(p: PhotoRow): Promise<boolean> {
  const { data, error } = await supabase.storage.from('photos').download(p.path_original)
  if (error || !data) return false
  return (await sha256Hex(data)) === p.sha256
}

export async function adminDeletePhoto(p: PhotoRow) {
  await supabase.storage.from('photos').remove([p.path_original, p.path_stamped])
  const { error } = await supabase.from('photos').delete().eq('id', p.id)
  if (error) throw error
}
