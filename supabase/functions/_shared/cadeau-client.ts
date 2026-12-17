// Cadeau du client (01/12/2026, SQL 134). Rien d'automatique : le message part quand la saisie (ou le bureau) clique sur le bouton,
// au rappel du client APRÈS la signature (documents reçus, pièce commandée), AVANT la pose : « comme convenu, vous recevrez un cadeau ».
// Carte cadeau (25 à 250 €, reçue par e-mail) ou cadeau physique (ceux de la pub). E-mail + SMS : trace écrite de l'engagement.
// À « Pose terminée » (bouton aussi) : e-mail + SMS de remerciement, rappel du cadeau, lien pour laisser un avis Google.
// Logique pure (textes), testée par vitest ; envoi dans la fonction « technicien ».
import { emailLayout, esc } from './email-layout.ts'
import { STOP_MENTION } from './sms.ts'

/** Lien « Laisser un avis Google » de la fiche Eco Habitat (fourni par le propriétaire le 01/12/2026) ; remplaçable par le secret GOOGLE_AVIS_URL */
export const AVIS_GOOGLE = 'https://search.google.com/local/writereview?placeid=ChIJgSrrLrtQiiARThjdPNob5xo'

export type TypeCadeau = 'cheque' | 'objet'
// 02/12/2026 : virement instantané (25 à 250 €) en plus de la carte cadeau ; même type « cheque » en base (somme d'argent, sans TVA), `virement: true`
export interface CadeauChoix { id: string; nom: string; type: TypeCadeau; valeur: number | null; virement?: boolean }

// 15/12/2026 (propriétaire) : de 10 à 200 € de 10 en 10, puis 250 et 300 € ; et n'importe quel montant (« Autre montant »)
export const CHEQUES = [...Array.from({ length: 20 }, (_, i) => (i + 1) * 10), 250, 300] as const
export const MONTANT_MAX = 2000
/** Cadeaux physiques de la pub (même liste que l'onglet Marge, sans les inactifs) */
export const OBJETS: { id: string; nom: string }[] = [
  { id: 'gta', nom: 'Jeu GTA' },
  { id: 'switch_lite', nom: 'Nintendo Switch Lite' },
  { id: 'tineco', nom: 'Aspirateur Tineco' },
  { id: 'ipad7', nom: 'iPad' },
  { id: 'air_fryer', nom: 'Ninja Air Fryer' },
  { id: 'trottinette', nom: 'Trottinette électrique' },
  { id: 'creami', nom: 'Machine Ninja Creami' },
  { id: 'pc', nom: 'PC portable' },
]
// id « cheque_<montant> » gardé (déjà en base) ; affiché « Carte cadeau de 100 € »
export const CADEAUX: CadeauChoix[] = [
  ...CHEQUES.map((v) => ({ id: `cheque_${v}`, nom: `Carte cadeau de ${v} €`, type: 'cheque' as const, valeur: v })),
  ...CHEQUES.map((v) => ({ id: `virement_${v}`, nom: `Virement instantané de ${v} €`, type: 'cheque' as const, valeur: v, virement: true })),
  ...OBJETS.map((o) => ({ ...o, type: 'objet' as const, valeur: null })),
]
export function cadeauDe(id: unknown): CadeauChoix | undefined {
  if (typeof id !== 'string') return undefined
  const connu = CADEAUX.find((c) => c.id === id)
  if (connu) return connu
  // montant libre : « cheque_35 », « virement_120 » (entier, 1 à 2 000 €) ; anciens montants (25, 75…) toujours reconnus
  const m = /^(cheque|virement)_([1-9]\d{0,3})$/.exec(id), v = m ? Number(m[2]) : 0
  if (!m || v > MONTANT_MAX) return undefined
  return m[1] === 'virement' ? { id, nom: `Virement instantané de ${v} €`, type: 'cheque', valeur: v, virement: true } : { id, nom: `Carte cadeau de ${v} €`, type: 'cheque', valeur: v }
}

const bonjour = (prenom?: string | null) => (prenom?.trim() ? `Bonjour ${prenom.trim()}` : 'Bonjour')
const P = (t: string) => `<p style="margin:0 0 12px;font-size:16px;line-height:1.5">${t}</p>`
/** Quand et comment il le reçoit : JAMAIS « tout de suite » (le cadeau part environ 2 semaines après, on dit « dans les prochains jours ») */
const RIB = 'Pour le virement, il nous faudra votre RIB : envoyez-le simplement en réponse à notre e-mail.'
const reception = (c: CadeauChoix, fait: boolean) => c.virement
  ? `${fait ? 'Dans les prochains jours' : 'À l’issue de l’intervention, dans les prochains jours'}, vous recevrez votre virement instantané de ${c.valeur} €. ${RIB}`
  : c.type === 'cheque'
  ? `${fait ? 'Dans les prochains jours' : 'À l’issue de l’intervention, dans les prochains jours'}, vous recevrez un e-mail avec le code de votre carte cadeau, à dépenser comme vous le souhaitez.`
  : `${fait ? 'Dans les prochains jours' : 'À l’issue de l’intervention, dans les prochains jours'}, vous recevrez votre cadeau.`
/** Après la pose : « Votre carte cadeau de 100 € vous sera envoyée par e-mail dans les prochains jours. » */
const envoiApres = (c: CadeauChoix) => c.virement
  ? `Votre virement instantané de ${c.valeur} € vous sera envoyé dans les prochains jours. ${RIB}`
  : c.type === 'cheque'
  ? `Votre ${c.nom.charAt(0).toLowerCase()}${c.nom.slice(1)} vous sera envoyée par e-mail dans les prochains jours (avec son code, à dépenser comme vous le souhaitez).`
  : `Votre cadeau (${c.nom}) vous sera remis dans les prochains jours.`
const rdvTexte = (quand: string | null | undefined, fait: boolean) => fait ? 'Votre intervention est faite.'
  : quand ? `Votre intervention : ${quand}.` : 'La date de votre intervention vous sera confirmée très vite.'

export interface Mail { subject: string; html: string; text: string }

/** Confirmation du cadeau convenu au téléphone. `quand` : rendez-vous en clair (« jeudi 3 décembre à 15 h 00 ») ; `fait` : intervention déjà faite */
export function smsCadeau(o: { prenom?: string | null; cadeau: CadeauChoix; quand?: string | null; fait: boolean }): string {
  return [`${bonjour(o.prenom)},`, 'Merci pour votre confiance !',
    `Comme convenu, vous allez recevoir un cadeau : ${o.cadeau.nom}.`, reception(o.cadeau, o.fait), rdvTexte(o.quand, o.fait),
    "L'équipe Eco Habitat", STOP_MENTION].join('\n')
}
export function mailCadeau(o: { baseUrl: string; prenom?: string | null; cadeau: CadeauChoix; quand?: string | null; fait: boolean }): Mail {
  const intro = o.fait ? 'Merci pour votre confiance !' : 'Merci pour votre confiance ! Nous avons bien reçu vos documents signés et votre pièce est commandée.'
  const encadre = `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:4px 0 16px;border:1px solid #ECE3DE;border-radius:12px;border-collapse:separate"><tr><td style="padding:14px 16px;font-size:13px;color:#5E5955">Votre cadeau</td></tr><tr><td style="padding:0 16px 14px;font-size:20px;font-weight:800">🎁 ${esc(o.cadeau.nom)}</td></tr></table>`
  return {
    subject: `Eco Habitat : votre cadeau est confirmé 🎁`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre cadeau est confirmé', preheader: `Comme convenu : ${o.cadeau.nom}`,
      body: P(`${esc(bonjour(o.prenom))},`) + P(esc(intro)) + P('Comme convenu avec vous au téléphone, vous allez recevoir un cadeau :') + encadre
        + P(esc(reception(o.cadeau, o.fait))) + P(esc(rdvTexte(o.quand, o.fait)).replace(/ : (.+)\.$/, ' : <b>$1</b>.'))
        + P('Ce message confirme notre engagement. Pour toute question, répondez simplement à cet e-mail.') }),
    text: [`${bonjour(o.prenom)},`, intro, 'Comme convenu avec vous au téléphone, vous allez recevoir un cadeau :', `🎁 ${o.cadeau.nom}`,
      reception(o.cadeau, o.fait), rdvTexte(o.quand, o.fait), 'Ce message confirme notre engagement.', "L'équipe Eco Habitat"].join('\n'),
  }
}

/** Pose terminée : merci, rappel du cadeau (s'il y en a un), lien pour laisser un avis Google (s'il est réglé) */
export function smsMerci(o: { prenom?: string | null; cadeau?: CadeauChoix | null; avis?: string | null }): string {
  return [`${bonjour(o.prenom)},`, 'Votre intervention est terminée. Merci pour votre confiance !',
    o.cadeau ? envoiApres(o.cadeau) : '',
    o.avis ? `Votre avis nous aide beaucoup : ${o.avis}` : '', "L'équipe Eco Habitat", STOP_MENTION].filter(Boolean).join('\n')
}
export function mailMerci(o: { baseUrl: string; prenom?: string | null; cadeau?: CadeauChoix | null; avis?: string | null }): Mail {
  return {
    subject: 'Eco Habitat : votre intervention est terminée, merci !',
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Intervention terminée', preheader: 'Merci pour votre confiance.',
      body: P(`${esc(bonjour(o.prenom))},`) + P('Votre intervention est terminée. Merci pour votre confiance !')
        + (o.cadeau ? P(esc(envoiApres(o.cadeau)).replace(esc(o.cadeau.nom.charAt(0).toLowerCase() + o.cadeau.nom.slice(1)), (m) => `<b>${m}</b>`).replace(esc(o.cadeau.nom), (m) => `<b>${m}</b>`)) : '')
        + (o.avis ? P('Votre avis nous aide beaucoup : il ne prend qu’une minute.') : ''),
      ...(o.avis ? { cta: { label: 'Laisser un avis Google', url: o.avis } } : {}) }),
    text: [`${bonjour(o.prenom)},`, 'Votre intervention est terminée. Merci pour votre confiance !', o.cadeau ? envoiApres(o.cadeau) : '',
      o.avis ? `Laisser un avis Google : ${o.avis}` : '', "L'équipe Eco Habitat"].filter(Boolean).join('\n'),
  }
}

/** 02/12/2026 : demande d'avis Google, envoyée par la saisie au téléphone avec le client (dossier en attente de facturation). E-mail seulement. */
export function mailAvis(o: { baseUrl: string; prenom?: string | null; avis: string }): Mail {
  return {
    subject: 'Eco Habitat : votre avis compte pour nous',
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre avis compte pour nous', preheader: 'Une minute pour nous laisser un avis Google.',
      body: P(`${esc(bonjour(o.prenom))},`) + P('Merci encore pour votre confiance !') + P('Comme convenu au téléphone, voici le lien pour laisser votre avis sur Google. Cela ne prend qu’une minute et nous aide énormément.'),
      cta: { label: 'Laisser un avis Google', url: o.avis } }),
    text: `${bonjour(o.prenom)},\nMerci encore pour votre confiance !\nComme convenu au téléphone, voici le lien pour laisser votre avis sur Google (une minute) : ${o.avis}\nL'équipe Eco Habitat`,
  }
}
