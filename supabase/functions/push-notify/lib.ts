// Logique pure de la fonction push-notify (testée par vitest, sans Deno ni réseau).
export const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send'
export const BATCH = 100   // l'API Expo accepte 100 messages par envoi

export type Kind = 'tech' | 'calibreur' | 'proposition' | 'message'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseReq(body: unknown): { ok: true; dossier_id: string; kind: Kind; pour: 'technicien' | 'calibreur' | 'tous' | null } | { ok: false; error: string } {
  const b = body && typeof body === 'object' ? (body as { dossier_id?: unknown; kind?: unknown; pour?: unknown }) : {}
  if (typeof b.dossier_id !== 'string' || !UUID.test(b.dossier_id)) return { ok: false, error: 'Dossier invalide.' }
  if (b.kind !== 'tech' && b.kind !== 'calibreur' && b.kind !== 'proposition' && b.kind !== 'message') return { ok: false, error: 'Type invalide.' }
  if (b.kind === 'message' && b.pour === 'equipe') return { ok: false, error: 'Message pour l’équipe : personne à notifier.' }
  const pour = b.pour === 'technicien' || b.pour === 'calibreur' || b.pour === 'tous' ? b.pour : null
  return { ok: true, dossier_id: b.dossier_id, kind: b.kind, pour }
}
/** 10/12/2026 (audit) : destinataires d'un message selon « pour » (SQL 155) : technicien seul → ceux de « tech », calibreur seul → ceux de
 *  « calibreur » (mêmes conditions d'envoi du dossier), les deux / ancien appel sans « pour » → « message » (les deux) */
export function destinatairesKind(kind: Kind, pour: 'technicien' | 'calibreur' | 'tous' | null): Kind {
  if (kind !== 'message') return kind
  return pour === 'technicien' ? 'tech' : pour === 'calibreur' ? 'calibreur' : 'message'
}

export interface Info { commune?: string | null; prix?: number | null; plaque: string | null; marque: string | null; modele: string | null; date_intervention: string | null; heure_intervention: string | null; creneau: string | null }
export interface ExpoMessage { to: string; title: string; body: string; sound: 'default'; priority: 'high'; channelId: 'interventions'; data: { dossier_id: string; kind: Kind } }

const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
/** « 3 nov. à 09:30 » / « 3 nov. · Matin » / « 3 nov. » */
export function quand(i: Pick<Info, 'date_intervention' | 'heure_intervention' | 'creneau'>): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(i.date_intervention ?? '')
  if (!m) return ''
  const jour = `${Number(m[3])} ${MOIS[Number(m[2]) - 1] ?? ''}`.trim()
  const h = /^\d{2}:\d{2}/.test(i.heure_intervention ?? '') ? i.heure_intervention!.slice(0, 5) : null
  return h ? `${jour} à ${h}` : i.creneau ? `${jour} · ${i.creneau}` : jour
}

/** Messages courts, en français : ni nom du client ni adresse (l'écran de verrouillage du téléphone les afficherait). */
export function buildMessages(kind: Kind, dossierId: string, i: Info, tokens: string[]): ExpoMessage[] {
  const plaque = (i.commune ?? '').trim() || 'pose PAC'   // 17/12/2026 (CEE) : plus de plaque, la commune du logement
  // Message du bureau : jamais le texte dans la notification (écran de verrouillage), seulement la plaque
  if (kind === 'message') return [...new Set(tokens)].map((to) => ({ to, title: `Message du bureau · ${plaque}`, body: 'Ouvre le dossier pour le lire.', sound: 'default', priority: 'high', channelId: 'interventions', data: { dossier_id: dossierId, kind } }))
  const title = kind === 'proposition' ? `Nouveau rendez-vous proposé : ${plaque}` : kind === 'tech' ? `Nouvelle pose PAC : ${plaque}` : `Nouveau calibrage : ${plaque}`
  const body = [kind === 'proposition' ? (i.commune ?? '') : 'Pompe à chaleur', quand(i), kind === 'proposition' && i.prix != null ? `${i.prix} €` : ''].filter(Boolean).join(' · ') || 'Ouvre l’application pour voir le détail.'
  return [...new Set(tokens)].map((to) => ({ to, title, body, sound: 'default', priority: 'high', channelId: 'interventions', data: { dossier_id: dossierId, kind } }))
}

export const chunk = <T,>(a: T[], n = BATCH): T[][] => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n))

interface Ticket { status?: string; details?: { error?: string } }
/** Jetons que le service Expo déclare périmés (application désinstallée) : à retirer de la base. `tickets` dans l'ordre des messages envoyés. */
export function expiredTokens(messages: Pick<ExpoMessage, 'to'>[], tickets: Ticket[]): string[] {
  return messages.filter((_, i) => tickets[i]?.status === 'error' && tickets[i]?.details?.error === 'DeviceNotRegistered').map((m) => m.to)
}
export const delivered = (tickets: Ticket[]) => tickets.filter((t) => t?.status === 'ok').length
