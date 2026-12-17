import { emailLayout, esc } from '../_shared/email-layout.ts'
import { STOP_MENTION } from '../_shared/sms.ts'
import { RG_APPEL, rgAppelHtml, type Mail } from '../send-client-link/lib.ts'
// Textes des relances du lien sécurisé (logique pure, testée par vitest).
/** Relances J+1, J+2, J+4, J+7 après l'envoi du lien (77_relances_j1_j2_j4_j7.sql) : e-mail à chaque fois (même lien), SMS sans lien UNE fois, à J+1 (24/11/2026) */
export const DELAIS_H = [24, 48, 96, 168] as const
/** Étapes qui ajoutent un SMS (sans lien : « tout est dans votre boîte mail »). 24/11/2026 : UN seul SMS (J+1) ; depuis le 25/11 : SMS à CHAQUE relance (1 à 4),
 *  et seulement quand il manque l’avis d’impôt ou l'attestation (sinon le client n'est pas relancé du tout : voir bureauSeulement). */
// 25/11/2026 : le client est relancé par e-mail ET SMS à CHAQUE relance (J+1, J+2, J+4, J+7), seulement pour l’avis d’impôt et l'attestation.
export const ETAPES_SMS: readonly number[] = [1, 2, 3, 4]
/** Photos, date, déclaration (avis d’impôt et attestation déjà reçues) : jamais le client ; le bureau, par notification seulement,
 *  DEUX fois, à 48 h d'écart (relances J+2 et J+4). Ce qui manque encore sera fait pendant l'intervention. */
export const ETAPES_BUREAU: readonly number[] = [2, 3]
/** Ce pour quoi on relance le client : l’avis d’impôt et la taxe foncière, rien d'autre */
export const piecesClient = (m: readonly string[]): string[] => m.filter((c) => c.startsWith('carte_grise') || c.startsWith('attestation') || c.startsWith('identite'))
/** Numéro de la dernière relance (« dernier rappel ») */
export const DERNIERE = DELAIS_H.length

// Ce qui manque au portail, en codes stables calculés par la base (lien_relance_manquants, d'après portal_completude) ; « :refaire » = pièce à refaire.
// Libellés alignés sur CLIENT_SLOT_LABEL (src/contracts.ts) : la fonction Edge ne peut pas importer src/.
const LIBELLE: Record<string, { long: string; court: string }> = {
  // CEE (SQL 170) : codes internes conservés
  carte_grise: { long: 'Avis d’impôt', court: 'avis d’impôt' },
  attestation: { long: 'Taxe foncière', court: 'taxe foncière' },
  identite: { long: 'Carte d’identité (recto et verso)', court: 'carte d’identité' },
  photo_gros_plan: { long: 'Photo 1 · gros plan de l’impact', court: 'photo gros plan' },
  photo_plan_large: { long: 'Photo 2 · plan large', court: 'photo plan large' },
  photo_interieur: { long: 'Photo 3 · intérieur', court: 'photo intérieur' },
  date_sinistre: { long: 'Date du sinistre', court: 'date du sinistre' },
  declaration: { long: 'Enregistrer votre déclaration (bouton « Enregistrer ma déclaration »)', court: 'déclaration à enregistrer' },
}
const lib = (code: string, f: 'long' | 'court'): string => {
  const [c, etat] = code.split(':'), l = LIBELLE[c!]?.[f] ?? c!
  return etat === 'refaire' ? `${l} (à refaire)` : l
}
/** Liste des éléments manquants, en clair (e-mails) */
export const manquantsLongs = (m: readonly string[]): string[] => m.map((c) => lib(c, 'long'))
/** Liste courte (SMS) */
export const manquantsCourts = (m: readonly string[]): string[] => m.map((c) => lib(c, 'court'))

/** Le client n'est relancé (e-mail, et un seul SMS) que s'il manque l’avis d’impôt ou l'attestation. Tout le reste (photos, date,
 *  déclaration…) : on ne relance PAS le client, on prévient le bureau par notification dans l'app des dossiers (demande du 24/11/2026). */
export const bureauSeulement = (m: readonly string[]): boolean =>
  m.length > 0 && !m.some((c) => c.startsWith('carte_grise') || c.startsWith('attestation') || c.startsWith('identite'))

/** Heure de Paris (0-23) d'un instant */
export const heureParis = (d: Date): number => Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Paris' }).format(d))
/** Les relances ne partent qu'entre 08:00 et 21:00 (heure de Paris) */
export const dansFenetreEnvoi = (d: Date): boolean => { const h = heureParis(d); return h >= 8 && h < 21 }

const INTRO: Record<number, string> = {
  1: 'Nous n’avons pas encore reçu vos informations. Votre portail sécurisé vous attend : cela ne prend que quelques minutes.',
  2: 'Votre dossier est toujours en attente de vos informations. Pour que nous puissions le traiter, merci de le compléter dès que possible.',
  3: 'Votre dossier n’a toujours pas pu avancer. Il suffit de téléverser vos documents et de cliquer sur « Terminer ma déclaration ».',
  4: 'Votre dossier est toujours incomplet. Sans vos documents et votre déclaration, nous ne pouvons pas planifier l’intervention.',
  5: 'Dernier rappel : sans vos informations, nous ne pouvons pas poursuivre la prise en charge de votre sinistre.',
}

export function buildRelanceEmail(o: { etape: number; prenom?: string | null; link: string; expires: Date; baseUrl: string; manquants: readonly string[] }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const intro = INTRO[o.etape] ?? INTRO[1]!
  const todo = manquantsLongs(o.manquants)
  const exp = o.expires.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' })
  const subject = o.etape === DERNIERE ? 'Eco Habitat : dernier rappel pour votre dossier' : 'Eco Habitat : votre dossier attend vos informations'
  const text = `${hello}\n\n${intro}\n\nIl manque encore :\n${todo.map((t) => `- ${t}`).join('\n')}\n\n${RG_APPEL}\n\nAccéder à mon portail : ${o.link}\n\nCe lien remplace le précédent. Il est personnel et valable jusqu’au ${exp}. Vous pouvez vous arrêter et reprendre plus tard avec le même lien.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: o.etape === DERNIERE ? 'Dernier rappel' : 'Votre dossier attend vos informations', preheader: 'Quelques minutes suffisent pour compléter votre dossier.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 10px">${esc(intro)}</p><p style="margin:0 0 6px"><b>Il manque encore :</b></p><ul style="margin:0 0 14px;padding-left:20px">${todo.map((t) => `<li style="margin:0 0 4px">${esc(t)}</li>`).join('')}</ul>${rgAppelHtml(o.baseUrl)}`,
    cta: { label: 'Accéder à mon portail', url: o.link },
    note: `Ce lien remplace le précédent. Il est personnel et valable jusqu’au ${esc(exp)}. Ne le partagez pas.<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur : ${esc(o.link)}`,
  })
  return { subject, html, text }
}

/** SMS de relance : JAMAIS de lien (le lien et les explications sont dans l'e-mail envoyé juste avant) */
export function buildRelanceSms(o: { etape: number; manquants: readonly string[] }): string {
  return `Eco Habitat : ${o.etape === DERNIERE ? 'dernier rappel, ' : ''}votre dossier attend encore : ${manquantsCourts(o.manquants).join(', ')}. Toutes les infos et le lien de votre espace sont dans votre boîte mail. ${STOP_MENTION}`
}

/** E-mail au bureau à chaque relance : coordonnées du client et pièces manquantes, pour l'appeler */
export function buildRelanceBureauEmail(o: { etape: number; numero: string | null; plaque: string | null; prenom: string | null; nom: string | null; email: string; telephone: string | null; manquants: readonly string[]; canaux: string; crmUrl: string; baseUrl: string }): Mail {
  const quand = DELAIS_H[o.etape - 1] != null ? `J+${DELAIS_H[o.etape - 1] / 24}` : ''
  const client = [o.prenom, o.nom].filter((x) => x?.trim()).join(' ') || '—'
  const rows: [string, string][] = [['Dossier', [o.numero, o.plaque].filter(Boolean).join(' · ') || '—'], ['Client', client], ['Téléphone', o.telephone || '—'], ['E-mail', o.email],
    ['Il manque', manquantsLongs(o.manquants).join(' ; ') || '—'], ['Relance envoyée par', o.canaux === 'email+sms' ? 'e-mail et SMS' : 'e-mail seul']]
  const titre = `Relance ${o.etape}/${DERNIERE} (${quand}) : le dossier du client n’est pas encore complet`
  const text = `${titre}\n\n${rows.map(([k, v]) => `${k} : ${v}`).join('\n')}\n\n${o.etape === DERNIERE ? 'C’était la dernière relance automatique : appelez le client.\n\n' : ''}Ouvrir le dossier : ${o.crmUrl}`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: o.etape === DERNIERE ? 'Dernière relance envoyée : à appeler' : `Relance ${o.etape}/${DERNIERE} envoyée`, preheader: `${client} · ${o.telephone ?? ''}`,
    body: `<p style="margin:0 0 14px">${esc(titre)}.</p><table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#5b6b82;width:42%">${esc(k)}</td><td style="padding:6px 0"><b>${esc(v)}</b></td></tr>`).join('')}</table>${o.etape === DERNIERE ? '<p style="margin:14px 0 0"><b>C’était la dernière relance automatique : appelez le client.</b></p>' : ''}`,
    cta: { label: 'Ouvrir le dossier', url: o.crmUrl },
  })
  return { subject: `Relance ${o.etape}/${DERNIERE} · ${client}${o.numero ? ` · ${o.numero}` : ''}`, html, text }
}
