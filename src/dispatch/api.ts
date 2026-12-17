import { supabase } from '../supabase'
import { getFix } from '../lib/geo'

export interface ContactInfo { id: string; nom: string; prenom: string; entreprise: string | null; telephone: string | null; whatsapp: string | null; email: string | null }

// Mise à jour d'un dossier avec le GPS de l'action (journal d'audit). Renvoie un texte d'erreur ou null.
export async function patchDossier(id: string, fields: Record<string, unknown>): Promise<string | null> {
  const fix = await getFix(2500)
  const { error } = await supabase.from('dossiers').update({ ...fields, geo_lat: fix?.lat ?? null, geo_lng: fix?.lng ?? null, geo_acc: fix?.accuracy ?? null }).eq('id', id)
  return error ? error.message : null
}

// Le technicien « ouvre » / « termine » par fonction : heure du serveur, preuves minimales vérifiées côté base
export async function techMark(id: string, o: { seen?: boolean; done?: boolean }): Promise<string | null> {
  const fix = await getFix(2500)
  const { error } = await supabase.rpc('tech_mark', { p_dossier: id, p_seen: !!o.seen, p_done: o.done ?? null, p_lat: fix?.lat ?? null, p_lng: fix?.lng ?? null, p_acc: fix?.accuracy ?? null })
  return error ? error.message : null
}

export async function getContact(id: string | null | undefined): Promise<ContactInfo | null> {
  if (!id) return null
  const { data } = await supabase.from('contacts').select('id,nom,prenom,entreprise,telephone,whatsapp,email').eq('id', id).maybeSingle()
  return (data as ContactInfo | null) ?? null
}

/** Notification push sur le téléphone du technicien / du calibreur (application mobile), juste après l'envoi du dossier.
 *  Sans conséquence si elle échoue (personne n'a installé l'application, hors ligne…) : l'envoi du dossier, lui, est déjà fait. */
export async function notifyPush(dossierId: string, kind: 'tech' | 'calibreur' | 'proposition' | 'message', pour?: 'technicien' | 'calibreur' | 'tous' | 'equipe'): Promise<void> {
  // 10/12/2026 (audit) : « pour » d'un message : seul le destinataire choisi est notifié (le technicien et le calibreur ne se voient jamais)
  try { await supabase.functions.invoke('push-notify', { body: { dossier_id: dossierId, kind, ...(kind === 'message' && pour ? { pour } : {}) } }) } catch { /* facultatif */ }
}

/** « Envoyer au technicien » en un clic : le rendez-vous est déjà affecté (technicien choisi par la prise de rendez-vous), on n'a pas à le redemander.
 *  Marque le dossier envoyé, remet « vu » à zéro et prévient le technicien dans son application. Retourne un message d'erreur, ou null. */
export async function envoyerAuTechnicien(id: string): Promise<string | null> {
  const m = await patchDossier(id, { sent_to_tech_at: new Date().toISOString(), tech_seen_at: null })
  if (!m) void notifyPush(id, 'tech')
  return m
}
