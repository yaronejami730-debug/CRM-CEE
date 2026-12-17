// Ringover (téléphonie) : fonctions pures, testées par vitest (src/edge/ringover.test.ts).
// API publique v2 (https://developer.ringover.com, fichier openapi_public.yml lu le 24/11/2026) :
//   en-tête « Authorization: <clé> » ; POST /contacts { contacts: [{ firstname, lastname, company, is_shared, numbers: [{ number, type }] }] }
//   (number = entier E.164 sans « + », 50 contacts au plus, réponse 201 = tableau d'identifiants) ; GET /contacts?search= ;
//   POST /calls { filter: 'ADVANCED', advanced: { ext_numbers: [entier] }, start_date, end_date } : 15 jours au plus par requête.
export const API = 'https://public-api.ringover.com/v2'
export const FENETRE_JOURS = 15
/** Nombre de fenêtres de 15 jours lues pour un dossier (4 = 60 jours) */
export const MAX_FENETRES = 4

/** Numéro au format Ringover : chiffres seuls avec l'indicatif (06 12 34 56 78 → 33612345678). null si inutilisable. */
export function e164(raw: string | null | undefined): string | null {
  if (!raw) return null
  let d = raw.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = '33' + d.slice(1)
  d = d.replace(/\D/g, '')
  return /^[1-9]\d{7,14}$/.test(d) ? d : null
}

const propre = (s: string | null | undefined, max: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

/** Le contact envoyé chez Ringover pour un dossier. Le numéro du dossier va dans « société » : il s'affiche avec le nom quand le client appelle. */
export function contactRingover(d: { numero: string | null; client_prenom: string | null; client_nom: string | null }, numero: string) {
  const prenom = propre(d.client_prenom, 80), nom = propre(d.client_nom, 80)
  return {
    firstname: prenom || (nom ? '' : 'Client'), lastname: nom,
    company: d.numero ? `Eco Habitat · ${propre(d.numero, 40)}` : 'Eco Habitat',
    is_shared: true,   // visible par toute l'équipe, pas seulement par le titulaire de la clé
    numbers: [{ number: Number(numero), type: 'mobile' }],
  }
}

/** Un contact renvoyé par la recherche porte-t-il ce numéro ? (la recherche Ringover est approximative : on vérifie nous-mêmes) */
export function porteNumero(contact: unknown, numero: string): boolean {
  const nums = (contact as { numbers?: unknown } | null)?.numbers
  if (!Array.isArray(nums)) return false
  return nums.some((n) => String((n as { number?: unknown } | null)?.number ?? '').replace(/\D/g, '') === numero)
}

/** Fenêtres de 15 jours, de la plus récente à la plus ancienne, sans remonter avant `depuis` */
export function fenetres(maintenant: Date, depuis: Date, max = MAX_FENETRES): { start_date: string; end_date: string }[] {
  const out: { start_date: string; end_date: string }[] = []
  let fin = maintenant.getTime() + 3600_000   // une heure de marge (horloges)
  for (let i = 0; i < max && fin > depuis.getTime(); i++) {
    const debut = Math.max(fin - FENETRE_JOURS * 86400_000, depuis.getTime())
    out.push({ start_date: new Date(debut).toISOString(), end_date: new Date(fin).toISOString() })
    fin = debut
  }
  return out
}

export interface Appel { id: string; le: string; sens: 'entrant' | 'sortant'; etat: string; decroche: boolean; duree: number | null; par: string; enregistrement: string | null; messagerie: string | null }

const ETATS: Record<string, string> = { ANSWERED: 'Décroché', MISSED: 'Manqué', CANCELLED: 'Annulé', VOICEMAIL: 'Messagerie', FAILED: 'Échec', QUEUE_TIMEOUT: 'Sans réponse (file d’attente)',
  BLIND_TRANSFERED: 'Transféré', PERMANENT_TRANSFERED: 'Renvoyé', NOANSWER_TRANSFERED: 'Renvoyé (sans réponse)', ANNOUNCE: 'Annonce' }
/** Seuls les liens du stockage Ringover sont transmis au navigateur */
const lienSur = (u: unknown): string | null => (typeof u === 'string' && /^https:\/\/cdn(-eu|-us)?\.ringover\.com\//.test(u) ? u : null)

/** Un appel Ringover → ce que le CRM affiche */
export function resumeAppel(c: Record<string, unknown>): Appel | null {
  const le = typeof c.start_time === 'string' ? c.start_time : ''
  if (!le) return null
  const etat = typeof c.last_state === 'string' ? c.last_state : ''
  const u = c.user as { concat_name?: unknown; firstname?: unknown; lastname?: unknown } | null | undefined
  const par = u ? String(u.concat_name ?? [u.firstname, u.lastname].filter(Boolean).join(' ')).trim() : ''
  return {
    id: String(c.cdr_id ?? c.call_id ?? le), le, sens: c.direction === 'out' ? 'sortant' : 'entrant',
    etat: ETATS[etat] ?? (etat ? etat.toLowerCase().replace(/_/g, ' ') : '—'), decroche: c.is_answered === true,
    duree: typeof c.incall_duration === 'number' ? c.incall_duration : null, par,
    enregistrement: lienSur(c.record), messagerie: lienSur(c.voicemail),
  }
}

/** Appels de plusieurs fenêtres : sans doublon, du plus récent au plus ancien */
export function fusionner(listes: Record<string, unknown>[][]): Appel[] {
  const vus = new Map<string, Appel>()
  for (const l of listes) for (const c of l) { const a = resumeAppel(c); if (a && !vus.has(a.id)) vus.set(a.id, a) }
  return [...vus.values()].sort((a, b) => b.le.localeCompare(a.le))
}

/** Numéro du client dans un appel Ringover (chiffres avec l'indicatif). Champs lus dans l'ordre : contact_number, puis le numéro « en face »
 *  selon le sens de l'appel (from_number pour un appel reçu, to_number pour un appel passé). null si absent. */
export function numeroExterne(c: Record<string, unknown>): string | null {
  const brut = c.contact_number ?? (c.direction === 'out' ? c.to_number : c.from_number)
  if (brut == null || brut === '') return null
  return e164(String(brut).startsWith('+') || String(brut).startsWith('0') ? String(brut) : `+${String(brut).replace(/\D/g, '')}`)
}

/** Un appel est terminé (et peut entrer dans la messagerie) quand Ringover lui donne une heure de fin ou un état final */
export const appelTermine = (c: Record<string, unknown>): boolean => (typeof c.end_time === 'string' && c.end_time !== '') || (typeof c.last_state === 'string' && c.last_state !== '' && c.last_state !== 'ONGOING')

const dureeFr = (s: number | null) => (s == null || s <= 0 ? '' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`)
/** Texte du message (messagerie du dossier) pour un appel */
export function texteAppel(a: Appel): string {
  const tete = a.sens === 'entrant' ? '📲 Appel reçu du client' : '📞 Appel passé au client'
  const details = [a.etat, dureeFr(a.duree), a.par ? `par ${a.par}` : ''].filter(Boolean).join(' · ')
  const suite = a.enregistrement ? 'Enregistrement ci-dessous.' : a.messagerie ? 'Message vocal ci-dessous.' : a.decroche ? 'Pas d’enregistrement pour cet appel.' : ''
  return [`${tete} · ${details}`, suite].filter(Boolean).join('\n')
}

/** Contact Ringover pour une fiche du CRM qui n'est pas un dossier (prospect, technicien, partenaire…) : « société » = sa nature */
export function contactLibre(f: { prenom: string | null; nom: string | null; societe: string | null }, numero: string) {
  const prenom = propre(f.prenom, 80), nom = propre(f.nom, 80)
  return {
    firstname: prenom || (nom ? '' : 'Contact'), lastname: nom,
    company: `Eco Habitat · ${propre(f.societe, 60) || 'Contact'}`,
    is_shared: true,
    numbers: [{ number: Number(numero), type: 'mobile' }],
  }
}
