import { emailLayout, esc } from '../_shared/email-layout.ts'
import { STOP_MENTION } from '../_shared/sms.ts'
import { ligneMailPhoto, zoneDossier, type Zone } from '../_shared/photos-vitrage.ts'
// Logique pure de la fonction send-client-link (testée par vitest, sans Deno ni réseau).
/** Pourquoi le lien est (re)envoyé : e-mail du client corrigé, autre document demandé, photo à refaire. Sans motif : envoi normal du lien. */
export type Motif = 'email_modifie' | 'document' | 'refaire'
/** `voir` : renvoie le lien actuel sans rien envoyer ; `regenerer` : nouveau lien (l'ancien cesse de marcher), seulement à la demande du bureau. */
export interface SendRequest { dossier_id: string; sms: boolean; ttl_days: number; motif?: Motif; message?: string; voir?: boolean; regenerer?: boolean }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function parseSend(b: unknown): { ok: true; req: SendRequest } | { ok: false; error: string } {
  if (!b || typeof b !== 'object') return { ok: false, error: 'Requête invalide.' }
  const o = b as Record<string, unknown>
  if (typeof o.dossier_id !== 'string' || !UUID.test(o.dossier_id)) return { ok: false, error: 'Dossier invalide.' }
  const ttl = o.ttl_days === undefined ? 90 : o.ttl_days   // un seul lien pour tout le dossier (22/11/2026) : 90 jours, prolongé à chaque envoi
  if (typeof ttl !== 'number' || !Number.isInteger(ttl) || ttl < 1 || ttl > 90) return { ok: false, error: 'Durée de validité : 1 à 90 jours.' }
  if (o.sms !== undefined && typeof o.sms !== 'boolean') return { ok: false, error: 'Requête invalide.' }
  if (o.motif !== undefined && o.motif !== 'email_modifie' && o.motif !== 'document' && o.motif !== 'refaire') return { ok: false, error: 'Requête invalide.' }
  if (o.message !== undefined && (typeof o.message !== 'string' || o.message.length > 300)) return { ok: false, error: 'Message trop long (300 caractères au plus).' }
  const message = typeof o.message === 'string' && o.message.trim() ? o.message.trim() : undefined
  if ((o.voir !== undefined && typeof o.voir !== 'boolean') || (o.regenerer !== undefined && typeof o.regenerer !== 'boolean')) return { ok: false, error: 'Requête invalide.' }
  return { ok: true, req: { dossier_id: o.dossier_id, sms: o.sms === true, ttl_days: ttl, motif: o.motif as Motif | undefined, message, voir: o.voir === true, regenerer: o.regenerer === true } }
}

/** Numéro français → format international sans « + » attendu par Brevo (06… → 336…). null si inexploitable. */
export function normalizePhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  let d = raw.replace(/[^\d+]/g, '')
  if (d.startsWith('+')) d = d.slice(1)
  else if (d.startsWith('00')) d = d.slice(2)
  else if (d.startsWith('0')) d = '33' + d.slice(1)
  return /^[1-9]\d{7,14}$/.test(d) ? d : null
}

export function portalLink(base: string, token: string): string {
  return `${base.replace(/\/+$/, '')}/c/${token}`
}

const dateFR = (d: Date) => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' })

export interface Mail { subject: string; html: string; text: string }
/** E-mail envoyé par le conseiller pendant l'appel (ou juste après) : l'accès au portail sécurisé où téléverser documents et photos. */
export function buildEmail(o: { prenom?: string | null; link: string; expires: Date; baseUrl?: string; motif?: Motif; message?: string; zone?: Zone }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const exp = dateFR(o.expires)
  // Court : le conseiller a déjà expliqué la démarche au téléphone ; l'e-mail rappelle les trois éléments demandés et porte le bouton.
  const complement = o.motif === 'email_modifie' ? null : o.motif === 'document' ? 'Un conseiller vous demande un document supplémentaire :' : o.motif === 'refaire' ? 'Un conseiller vous demande de refaire une photo ou un document :' : null
  const intro = o.motif === 'email_modifie' ? 'La modification de votre e-mail a bien été prise en compte. Voici le lien de votre portail sécurisé :' : complement ? `${complement}` : 'Voici votre portail sécurisé pour téléverser vos documents :'
  const todo = o.motif ? [] : ['Votre avis d’impôt, scannée si possible', 'Votre taxe foncière (très important)', 'La date du sinistre', ligneMailPhoto(o.zone ?? zoneDossier({}))]
  const precision = complement && o.message ? o.message : null
  if (!o.motif) return buildPortalEmail({ hello, link: o.link, exp, baseUrl: o.baseUrl ?? new URL(o.link).origin, todo })
  const text = `${hello}\n\n${intro}\n${precision ? `« ${precision} »\n` : ''}${todo.map((t, n) => `${n + 1}. ${t}`).join('\n')}\n\nAccéder à mon portail : ${o.link}\n\nCe lien d’accès est personnel et valable jusqu’au ${exp}. Ne le partagez pas. Vous pouvez vous arrêter et reprendre plus tard avec le même lien.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl ?? new URL(o.link).origin, title: o.motif === 'email_modifie' ? 'Votre e-mail a été modifié' : complement ? 'Une pièce vous est demandée' : 'Votre portail sécurisé', preheader: o.motif === 'email_modifie' ? 'Voici le lien de votre portail sécurisé.' : 'Accédez à votre portail sécurisé pour déposer vos documents et vos photos.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 10px">${esc(intro)}</p>${precision ? `<p style="margin:0 0 10px;padding:10px 14px;background:#F7F9F5;border:1px solid #ECE3DE;border-radius:14px"><b>${esc(precision)}</b></p>` : ''}${todo.length ? `<ol style="margin:0;padding-left:20px">${todo.map((t) => `<li style="margin-bottom:6px">${esc(t)}</li>`).join('')}</ol>` : ''}`,
    cta: { label: 'Accéder à mon portail', url: o.link },
    note: `Ce lien d’accès est personnel et valable jusqu’au ${esc(exp)}. Ne le partagez pas. Vous pouvez vous arrêter et reprendre plus tard avec le même lien.<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(o.link)}`,
  })
  return { subject: o.motif === 'email_modifie' ? 'Eco Habitat : votre e-mail a bien été modifié' : complement ? 'Eco Habitat : une pièce vous est demandée' : 'Eco Habitat : votre portail sécurisé pour téléverser vos documents', html, text }
}

/** Envoi normal du lien (sans motif) : la liste des documents à fournir et le bouton, et (09/12/2026) l'annonce de l'appel de Réseau Glace. */

/** 09/12/2026 (demande du gérant) : mêmes numéros pour tous les dossiers. Dans le mail du lien et dans la relance. */
export const RG_TEL = ['09 72 73 32 27', '01 84 80 31 51'] as const
export const RG_APPEL = `Comme convenu par téléphone, un gestionnaire de dossier Réseau Glass va vous recontacter au ${RG_TEL[0]} ou au ${RG_TEL[1]}. Pensez à décrocher : cet appel permet d’avancer votre dossier.`
/** HTML (09/12/2026) : encadré centré : logo Reseauglass (public/reseauglass-logo.png, servi par le site), la phrase,
 *  les deux numéros en gros (appel en un appui sur téléphone), puis « Pensez à décrocher ». Tableaux : rendu stable dans les messageries. */
export const rgAppelHtml = (baseUrl: string) => {
  const tel = (n: string) => `<a href="tel:+33${n.replace(/\s/g, '').slice(1)}" style="display:inline-block;margin:4px 6px;padding:9px 16px;background:#FFFFFF;border:1px solid #F0C9B3;border-radius:999px;color:#1C1917;font-size:18px;font-weight:bold;letter-spacing:.5px;text-decoration:none;white-space:nowrap">📞 ${n}</a>`
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;border-collapse:separate"><tr><td align="center" style="padding:18px 16px 16px;background:#FFF4EC;border:1px solid #F6D3BF;border-radius:16px;text-align:center">`
    + `<img src="${esc(baseUrl.replace(/\/$/, ''))}/reseauglass-logo.png" alt="Reseauglass" width="150" height="32" style="display:block;margin:0 auto 12px;border:0;width:150px;height:32px">`
    + `<p style="margin:0 0 10px;font-size:15px;line-height:1.5;color:#1C1917">Comme convenu par téléphone, un gestionnaire de dossier<br><b>Reseauglass</b> va vous recontacter au :</p>`
    + `<div style="margin:0 0 10px">${tel(RG_TEL[0])}${tel(RG_TEL[1])}</div>`
    + `<p style="margin:0;font-size:13px;line-height:1.5;color:#78716C">Pensez à décrocher : cet appel permet d’avancer votre dossier.</p></td></tr></table>`
}
function buildPortalEmail(o: { hello: string; link: string; exp: string; baseUrl: string; todo: string[] }): Mail {
  const accroche = 'Pour démarrer votre dossier, merci de préparer :'
  const validite = `Ce lien d’accès est personnel et valable jusqu’au ${o.exp}. Ne le partagez pas. Vous pouvez vous arrêter et reprendre plus tard avec le même lien.`
  const text = `${o.hello}\n\n${accroche}\n${o.todo.map((t, n) => `${n + 1}. ${t}`).join('\n')}\n\n${RG_APPEL}\n\nJ’accède à mon portail : ${o.link}\n\n${validite}\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Vos documents à fournir', preheader: 'Accédez à votre portail pour déposer vos documents.',
    body: `<p style="margin:0 0 14px">${esc(o.hello)}</p><p style="margin:0 0 10px"><b>${esc(accroche)}</b></p><ol style="margin:0;padding-left:20px">${o.todo.map((t) => `<li style="margin-bottom:6px">${esc(t)}</li>`).join('')}</ol>${rgAppelHtml(o.baseUrl)}`,
    cta: { label: 'J’accède à mon portail', url: o.link },
    note: `${esc(validite)}<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(o.link)}`,
  })
  return { subject: 'Eco Habitat : vos documents à fournir', html, text }
}
/** SMS qui accompagne le lien : jamais de lien dans le SMS, il renvoie vers la boîte mail (où se trouve le lien). */
/** SMS du lien portail : SEUL SMS qui contient un lien (décision du 21/11/2026). Tous les autres SMS renvoient vers la boîte mail, sans lien. */
export const buildSms = (o: { link: string }) => `Eco Habitat : votre espace sécurisé pour envoyer vos documents et vos photos : ${o.link} Lien personnel, ne le partagez pas. ${STOP_MENTION}`

/** Corps des appels Brevo (https://developers.brevo.com) */
export function brevoEmailPayload(o: { senderName: string; senderEmail: string; to: string; toName?: string | null; mail: Mail }) {
  return { sender: { name: o.senderName, email: o.senderEmail }, to: [o.toName ? { email: o.to, name: o.toName } : { email: o.to }],
    subject: o.mail.subject, htmlContent: o.mail.html, textContent: o.mail.text, tags: ['portail-client'] }
}
export function brevoSmsPayload(o: { sender: string; recipient: string; content: string }) {
  return { sender: o.sender, recipient: o.recipient, content: o.content, type: 'transactional', tag: 'portail-client' }
}
/** Expéditeur SMS Brevo : 3 à 11 caractères alphanumériques */
export const validSmsSender = (s: string) => /^[A-Za-z0-9]{3,11}$/.test(s)

/** E-mail une fois le dossier enregistré (déclaration du client, puis transmission à Réseauglass) : un conseiller Réseauglass va recontacter le client. Bouton « Suivre mon sinistre » (lien de suivi, lecture seule). */
export function buildDeclaredEmail(o: { prenom?: string | null; numero: string; suiviLink: string; baseUrl: string }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const p1 = `Votre dossier ${o.numero} est bien enregistré.`
  const p2 = 'Un conseiller Réseauglass va vous recontacter afin de prendre en charge votre déclaration : il vérifiera vos garanties et le prix de votre franchise, puis organisera votre intervention.'
  const p3 = 'Cet appel se fera à trois : vous, votre conseiller Réseauglass et votre assurance, tous en même temps sur la même ligne.'
  const p4 = 'Vous pouvez suivre l’avancement de votre dossier à tout moment :'
  const text = `${hello}\n\n${p1}\n\n${p2}\n${p3}\n\n${p4}\n\nSuivre mon sinistre : ${o.suiviLink}\n\nCe lien de suivi est personnel. Il vous montre l’avancement de votre dossier, étape par étape.\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Votre dossier est bien enregistré', preheader: `Dossier ${o.numero} : un conseiller Réseauglass va vous recontacter dans les plus brefs délais.`,
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">Votre dossier <b>${esc(o.numero)}</b> est bien enregistré.</p><p style="margin:0 0 14px">${esc(p2)}<br>${esc(p3)}</p><p style="margin:0">${esc(p4)}</p>`,
    cta: { label: 'Suivre mon sinistre', url: o.suiviLink },
    note: `Ce lien de suivi est personnel : il montre l’avancement de votre dossier, étape par étape, sans donner accès à vos documents.<br>Si le bouton ne fonctionne pas, copiez cette adresse dans votre navigateur :<br>${esc(o.suiviLink)}`,
  })
  return { subject: `Eco Habitat : sinistre déclaré, dossier ${o.numero}`, html, text }
}

/** Alerte interne : nouvelle demande de rappel depuis la landing page (destinataire : LEAD_NOTIFY_EMAIL). */
export function buildLeadAlertEmail(o: { nom: string; telephone: string; email?: string; ville?: string; assureur?: string; landing?: string; doublon: boolean; crmUrl: string; baseUrl: string }): Mail {
  const rows: [string, string][] = [['Nom', o.nom || '—'], ['Téléphone', o.telephone], ['E-mail', o.email || '—'], ['Ville', o.ville || '—'], ['Assureur', o.assureur || '—']]
  if (o.landing) rows.push(['Landing page', o.landing])
  const text = `Nouvelle demande de rappel${o.doublon ? ' (numéro déjà connu)' : ''} :\n\n${rows.map(([k, v]) => `${k} : ${v}`).join('\n')}\n\nProspection : ${o.crmUrl}`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: o.doublon ? 'Nouvelle demande (numéro déjà connu)' : 'Nouvelle demande de rappel', preheader: `${o.nom || 'Prospect'} · ${o.telephone}`,
    body: `<p style="margin:0 0 14px">Une demande vient d’arriver depuis la landing page${o.doublon ? ' ; ce numéro était déjà dans Prospection' : ''}.</p>
<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:15px">${rows.map(([k, v]) => `<tr><td style="padding:6px 0;color:#5E564C;width:38%">${esc(k)}</td><td style="padding:6px 0;font-weight:bold">${esc(v)}</td></tr>`).join('')}</table>`,
    cta: { label: 'Ouvrir la Prospection', url: o.crmUrl },
  })
  return { subject: `Nouvelle demande de rappel : ${o.nom || o.telephone}`, html, text }
}

/** E-mail 1, immédiat : confirmation au prospect qui a laissé son e-mail (court, professionnel). L'e-mail 2 « préparation de votre dossier » suit quelques minutes plus tard (lead-followup). */
export function buildLeadAckEmail(o: { prenom?: string; baseUrl: string }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const p1 = 'Nous vous remercions de votre demande, elle a bien été enregistrée.'
  const p2 = 'Un conseiller Eco Habitat va prendre contact avec vous très prochainement pour faire le point sur votre situation et répondre à toutes vos questions. Nous restons à votre écoute.'
  const text = `${hello}\n\n${p1}\n\n${p2}\n\nÀ très bientôt,\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, cadre: 'demande', title: 'Votre demande a bien été enregistrée', preheader: 'Merci de votre confiance : un conseiller va vous rappeler.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">${esc(p1)}</p><p style="margin:0 0 14px">${esc(p2)}</p><p style="margin:0">À très bientôt,<br>Eco Habitat</p>`,
  })
  return { subject: 'Eco Habitat : votre demande a bien été enregistrée', html, text }
}

/** E-mail du code de vérification du suivi (6 chiffres, 10 minutes). */
export function buildOtpEmail(o: { prenom?: string | null; code: string; baseUrl: string }): Mail {
  const hello = o.prenom?.trim() ? `Bonjour ${o.prenom.trim()},` : 'Bonjour,'
  const intro = 'Voici votre code pour accéder au suivi de votre dossier :'
  const valid = 'Il est valable 10 minutes. Si vous n’êtes pas à l’origine de cette demande, ignorez simplement ce message.'
  const text = `${hello}\n\n${intro}\n\n${o.code}\n\n${valid}\n\nEco Habitat`
  const html = emailLayout({
    baseUrl: o.baseUrl, title: 'Votre code de vérification', preheader: 'Code pour accéder au suivi de votre dossier.',
    body: `<p style="margin:0 0 14px">${esc(hello)}</p><p style="margin:0 0 14px">${esc(intro)}</p><p style="margin:0 0 14px;font-size:30px;font-weight:bold;letter-spacing:8px;color:#4E8A2A">${esc(o.code)}</p><p style="margin:0">${esc(valid)}</p>`,
  })
  return { subject: 'Eco Habitat : votre code de vérification', html, text }
}
