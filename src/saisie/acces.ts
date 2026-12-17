// Accès au lien /saisie depuis l'écran de connexion du CRM (« Se connecter avec le code d'accès », 23/11/2026) : utile quand l'icône de
// l'écran d'accueil ouvre le CRM. Le serveur vérifie le code et renvoie le lien ; la session (2 h) est la même que dans la page du lien.
const FN_URL = (import.meta.env.VITE_SAISIE_URL as string | undefined) ?? (import.meta.env.DEV ? '/__saisie' : `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/saisie-dossier`)
export const CLE_SESSION = 'saisie-session'
/** 16/12/2026 (SQL 167-168) : une session par lien (lien principal et liens nominatifs ont chacun leur code) */
export const cleSession = (jeton: string) => `${CLE_SESSION}:${jeton.slice(0, 12)}`
export const CLE_JETON = 'saisie-jeton'

export function memoriserJeton(jeton: string) { try { localStorage.setItem(CLE_JETON, jeton) } catch { /* stockage indisponible */ } }

// 11/12/2026 : le code n'est plus envoyé tout seul « au 4e chiffre » (il pourra passer à 6-8 chiffres, cf. audit du 10/12).
// Longueur connue (donnée par le serveur, ou celle du dernier code accepté sur cet appareil) : envoi automatique à cette longueur.
// Longueur inconnue : envoi automatique après une courte pause de frappe (CODE_PAUSE_MS), ou tout de suite avec « Entrer ».
export const CLE_LONGUEUR = 'saisie-code-n'
export const CODE_PAUSE_MS = 1500
const longueurValide = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= 4 && n <= 8
export function memoriserLongueur(n: unknown) { if (longueurValide(n)) try { localStorage.setItem(CLE_LONGUEUR, String(n)) } catch { /* stockage indisponible */ } }
export function longueurCode(): number { try { const n = Number(localStorage.getItem(CLE_LONGUEUR)); return longueurValide(n) ? n : 0 } catch { return 0 } }
/** Envoi automatique immédiat ? Seulement si la longueur du code est connue et atteinte. */
export function codeComplet(code: string, longueur: number): boolean { return longueurValide(longueur) && code.length === longueur }
/** Envoi automatique après une pause de frappe ? Seulement si la longueur est inconnue et qu'on a au moins 4 chiffres. */
export function envoiApresPause(code: string, longueur: number): boolean { return !longueurValide(longueur) && code.length >= 4 }

export async function accesParCode(code: string): Promise<string> {
  let r: Response
  try { r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'acces', code }), cache: 'no-store', referrerPolicy: 'no-referrer' }) }
  catch { throw new Error('Connexion impossible. Vérifiez votre réseau.') }
  const j = (await r.json().catch(() => ({}))) as { jeton?: string; session?: string; exp?: number; error?: string }
  if (!r.ok || !j.jeton || !j.session || !j.exp) throw new Error(j.error ?? 'Code incorrect.')
  try { localStorage.setItem(cleSession(j.jeton), JSON.stringify({ session: j.session, exp: j.exp })) } catch { /* navigation privée */ }
  memoriserJeton(j.jeton); memoriserLongueur(code.length)
  return `/saisie/${j.jeton}/`
}
