import { supabase } from '../supabase'
import { cached, cachedFast, sbData } from './cache'
import { roleRef } from './role'
import { TECHNICIEN_VERS_STATUT, type AuditEntry, type Dossier, type Profile, type StatutTechnicien } from '../dossiers/types'
import type { PhotoRow } from '../dossiers/photoService'
import type { Item } from '../checklist/engine'
import type { DocRow } from '../documents/docService'

// Toutes les lectures passent par ici : réseau d'abord, cache local en secours.
const dossiersSource = () => (roleRef.admin ? 'dossiers' : 'dossiers_tech')
// La vue du technicien ne contient plus le statut brut (Facturé, Payé…) : on en tire un statut de parcours à partir de `statut_technicien`.
const withStatut = (d: Dossier): Dossier => (d.statut ? d : { ...d, statut: TECHNICIEN_VERS_STATUT[(d.statut_technicien ?? 'Ouvert') as StatutTechnicien] })
export const qDossiers = () => cached('dossiers', async () => (await sbData<Dossier[]>(supabase.from(dossiersSource()).select('*').order('created_at', { ascending: false }))).map(withStatut))
export const qDossier = (id: string) => cached(`dossier:${id}`, async () => { const d = await sbData<Dossier | null>(supabase.from(dossiersSource()).select('*').eq('id', id).maybeSingle()); return d && withStatut(d) })
// 15/12/2026 (latence) : à l'ouverture, le dossier déjà connu sur l'appareil s'affiche tout de suite ; le réseau le met à jour derrière
export const qDossierVite = (id: string, onFresh: (d: Dossier | null) => void) => cachedFast(`dossier:${id}`, async () => { const d = await sbData<Dossier | null>(supabase.from(dossiersSource()).select('*').eq('id', id).maybeSingle()); return d && withStatut(d) }, onFresh)
export const qAudit = (id: string) => cached(`audit:${id}`, () => sbData<AuditEntry[]>(supabase.from('audit_log').select('*').eq('dossier_id', id).order('created_at', { ascending: false })))
export const qItems = (id: string) => cached(`items:${id}`, () => sbData<Item[]>(supabase.from('checklist_items').select('*').eq('dossier_id', id)))
export const qPhotoRows = (id: string) => cached(`photos:${id}`, () => sbData<PhotoRow[]>(supabase.from('photos').select('*').eq('dossier_id', id).order('device_time')))
// Documents : réservés à l'interne (la base ne renvoie aucune ligne au technicien). Sans ligne, on lit seulement les catégories présentes
// (fonction doc_kinds : ni nom, ni fichier, ni auteur) pour que la checklist sache ce qui est déjà en place.
export const qDocRows = (id: string) => cached(`docs:${id}`, async () => {
  const rows = await sbData<DocRow[]>(supabase.from('dossier_documents').select('*').eq('dossier_id', id).order('created_at', { ascending: false }))
  if (rows.length) return rows
  const k = await sbData<{ kind: DocRow['kind']; signed: boolean }[] | null>(supabase.rpc('doc_kinds', { p_dossier: id }))
  return (k ?? []).map((x) => ({ id: `kind:${x.kind}:${x.signed}`, dossier_id: id, kind: x.kind, signed: x.signed, label: '', path: '', sha256: null, mime: '', size: null,
    signer_name: null, signed_at: null, numero: null, lat: null, lng: null, accuracy: null, created_by: null, created_at: '' }) as DocRow)
})
export const qSettings = () => cached('settings', () => sbData<{ key: string; value: unknown }[]>(supabase.from('app_settings').select('key,value')))
export const qTemplate = () => cached('tpl', () => sbData<{ config: unknown } | null>(supabase.from('checklist_templates').select('config').eq('active', true).maybeSingle()))
export const qProfiles = () => cached('profiles', () => sbData<Profile[]>(supabase.from('profiles').select('*').order('nom')))
export const qCalibreurs = () => cached('calibreurs', () => sbData<{ id: string; nom: string; prenom: string; entreprise: string | null }[]>(
  supabase.from('contacts').select('id,nom,prenom,entreprise').eq('type', 'Calibreur')))

// Précharge les dossiers actifs pour qu'ils restent ouvrables sans réseau (parking souterrain)
// 15/12/2026 (latence) : au plus une fois toutes les 10 min, quand le navigateur est libre (avant : ~130 requêtes à CHAQUE retour à la liste,
// qui passaient devant celles du dossier qu'on ouvre)
let dernierPrefetch = 0
export async function prefetch(rows: Dossier[]) {
  if (!navigator.onLine || Date.now() - dernierPrefetch < 10 * 60_000) return
  dernierPrefetch = Date.now()
  await new Promise<void>((ok) => { const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }; if (w.requestIdleCallback) w.requestIdleCallback(() => ok(), { timeout: 5000 }); else window.setTimeout(ok, 1500) })
  await Promise.allSettled([qSettings(), qTemplate(), qProfiles(), qCalibreurs()])
  for (const d of rows.filter((r) => r.statut !== 'Clos').slice(0, 25)) {
    await Promise.allSettled([qDossier(d.id), qItems(d.id), qPhotoRows(d.id), qDocRows(d.id), qAudit(d.id)])
  }
}
