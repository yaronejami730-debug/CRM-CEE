// Envoi de SMS par AllMySMS (API HTTPS 9.0). Logique pure pour la charge utile et la lecture de la réponse (testée par vitest) ;
// l'appel réseau est isolé dans sendAllMySms. Secrets : ALLMYSMS_LOGIN, ALLMYSMS_API_KEY, ALLMYSMS_SENDER (3 à 11 caractères alphanumériques, commence par une lettre).
export const ALLMYSMS_URL = 'https://api.allmysms.com/http/9.0/sendSms/'

export const validSender = (s: string) => /^[A-Za-z][A-Za-z0-9]{2,10}$/.test(s)

export interface SmsConfig { login: string; apiKey: string; sender: string }
/** Configuration complète et valide, sinon null (le SMS n'est alors pas proposé) */
export function smsConfig(env: (k: string) => string): SmsConfig | null {
  const login = env('ALLMYSMS_LOGIN').trim(), apiKey = env('ALLMYSMS_API_KEY').trim(), sender = (env('ALLMYSMS_SENDER') || 'ExpressPB').trim()
  return login && apiKey && validSender(sender) ? { login, apiKey, sender } : null
}

/** Corps du POST (formulaire) : numéro au format international sans « + » (ex. 33612345678) */
export function allMySmsForm(cfg: SmsConfig, to: string, text: string): URLSearchParams {
  const smsData = { DATA: { MESSAGE: text, TPOA: cfg.sender, SMS: [{ MOBILEPHONE: to }] } }
  return new URLSearchParams({ login: cfg.login, apiKey: cfg.apiKey, returnformat: 'json', smsData: JSON.stringify(smsData) })
}

/** 100 et 101 : SMS accepté (101 = programmé). Tout le reste est un échec. */
export const smsAccepted = (body: unknown): boolean => {
  const s = body && typeof body === 'object' ? String((body as { status?: unknown }).status ?? '') : ''
  return s === '100' || s === '101'
}

export async function sendAllMySms(cfg: SmsConfig, to: string, text: string): Promise<boolean> {
  try {
    const r = await fetch(ALLMYSMS_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: allMySmsForm(cfg, to, text) })
    const j = await r.json().catch(() => null)
    if (!r.ok || !smsAccepted(j)) { console.log(JSON.stringify({ erreur: 'allmysms', http: r.status, status: (j as { status?: unknown } | null)?.status ?? null })); return false }
    return true
  } catch { console.log(JSON.stringify({ erreur: 'allmysms-reseau' })); return false }
}

// ===== Modèles de SMS (texte validé par le propriétaire) =====
/** Mention exigée par AllMySMS pour que l'émetteur personnalisé (« ExpressPB ») s'affiche à la place d'un numéro (exemple officiel de leur documentation) */
export const STOP_MENTION = 'STOP au 36180'
/** Envoyé au client quand l'équipe a validé tous les documents (et la date du sinistre) : « Vos documents ont bien été vérifiés. Votre demande est prise en charge. » Pas plus, pas moins. */
export const smsDocumentsVerifies = () => `Vos documents ont bien été vérifiés. Votre demande est prise en charge. ${STOP_MENTION}`

/** SMS immédiat à la réception d'une demande de la landing (mobile 06/07 uniquement). La nuit (hors 07:30–21:00), pas de « très vite » : même règle que le mail 2. */
export const smsDemandeEnregistree = (jour = true) => `Eco Habitat : votre demande a bien été enregistrée. Un conseiller ${jour ? 'va vous recontacter très vite' : 'vous recontactera au plus vite'}. ${STOP_MENTION}`
