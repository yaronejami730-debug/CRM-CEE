// Mails de l'équipe terrain (25/11/2026) : techniciens (internes et partenaires) et calibreurs. Pas de compte : un lien + un code.
// Fonctions pures (aperçu local : apercu-mails). Envoi par Brevo depuis les fonctions Edge.
import { emailLayout, esc } from './email-layout.ts'
import { phraseMailPose, vueTech, zoneDossier, type Zone } from './photos-vitrage.ts'
import { COLLE_MAX_HT, euros, referenceFacture, referencePose } from './factures-tech.ts'

export interface Mail { subject: string; html: string; text: string }
export interface Intervention {
  numero?: string | null; client?: string | null; ville?: string | null; adresse?: string | null
  vehicule?: string | null; plaque?: string | null; vitrage?: string | null
  /** date et heure prévues, déjà en clair (ex. « jeudi 26 novembre à 9 h ») */
  quand?: string | null
  /** 09/12/2026 : zone des photos (éléments cochés par la saisie) */
  zone?: Zone
}

const P = (t: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.55">${t}</p>`
const bonjour = (prenom?: string | null) => P(`Bonjour${prenom ? ` ${esc(prenom)}` : ''},`)
function fiche(i: Intervention): string {
  const l = ([['Dossier', i.numero], ['Client', i.client], ['Rendez-vous', i.quand], ['Lieu', i.adresse || i.ville], ['Véhicule', [i.vehicule, i.plaque].filter(Boolean).join(' · ')], ['À remplacer', i.vitrage]] as [string, string | null | undefined][])
    .filter(([, v]) => v)
  if (!l.length) return ''
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:4px 0 14px;border:1px solid #ECE3DE;border-radius:12px;border-collapse:separate">${l.map(([k, v], n) =>
    `<tr><td style="padding:9px 14px;font-size:13px;color:#5E5955;width:110px;${n ? 'border-top:1px solid #ECE3DE;' : ''}">${k}</td><td style="padding:9px 14px;font-size:15px;font-weight:600;${n ? 'border-top:1px solid #ECE3DE;' : ''}">${esc(v!)}</td></tr>`).join('')}</table>`
}
const texte = (i: Intervention) => [i.numero && `Dossier ${i.numero}`, i.client, i.quand, i.adresse || i.ville, [i.vehicule, i.plaque].filter(Boolean).join(' · '), i.vitrage].filter(Boolean).join('\n')
const resume = (i: Intervention) => [i.client, i.ville].filter(Boolean).join(' · ')

// ===================== Technicien (interne ou partenaire) =====================

/** Création dans Équipe (ou lien renvoyé) : le lien de son app et son code */
export function mailLienTech(o: { baseUrl: string; prenom?: string | null; lien: string; code: string }): Mail {
  return {
    subject: 'Votre app technicien Eco Habitat',
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre app technicien', preheader: `Code d’accès : ${o.code}`,
      body: bonjour(o.prenom) + P('Voici votre app Eco Habitat. Vous y recevez les interventions, vous proposez vos dates, vous prenez les 4 photos pour l’expert et vous échangez avec le bureau.')
        + P(`Code d’accès : <b style="font-size:22px;letter-spacing:4px">${esc(o.code)}</b>`),
      cta: { label: 'Ouvrir mon app', url: o.lien },
      note: 'Sur iPhone : ouvrez le lien dans Safari, touchez Partager puis « Sur l’écran d’accueil », puis activez les notifications dans l’app. Sur Android : ouvrez le lien dans Chrome et activez les notifications. Le même lien sert à toute votre équipe.' }),
    text: `Votre app technicien Eco Habitat : ${o.lien}\nCode d'accès : ${o.code}`,
  }
}

/** Le bureau lui envoie un client : il propose ses dates */
export function mailNouvelleTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention }): Mail {
  return {
    subject: `Nouvelle intervention${resume(o.i) ? ` : ${resume(o.i)}` : ''} · proposez vos dates`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Nouvelle intervention', preheader: 'Proposez jusqu’à 3 dates, le bureau valide avec le client.',
      body: bonjour(o.prenom) + P('Le bureau vous confie une nouvelle intervention.') + fiche(o.i)
        + P('<b>Proposez jusqu’à 3 dates</b> (1 minimum) dans votre app. Le bureau appelle le client et vous confirme la date retenue.'),
      cta: { label: 'Proposer mes dates', url: o.lien } }),
    text: `Nouvelle intervention\n${texte(o.i)}\nProposez jusqu'à 3 dates : ${o.lien}`,
  }
}

/** Le bureau a validé une de ses dates avec le client */
export function mailConfirmeeTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention }): Mail {
  return {
    subject: `Intervention confirmée${o.i.quand ? ` le ${o.i.quand}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Intervention confirmée', preheader: o.i.quand ?? '',
      body: bonjour(o.prenom) + P('Le client a confirmé la date. Voici le rendez-vous :') + fiche(o.i)
        + P(phraseMailPose(o.i.zone ?? zoneDossier({}))),
      cta: { label: 'Voir l’intervention', url: o.lien } }),
    text: `Intervention confirmée\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Aucune date ne convient au client */
export function mailAutresDatesTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; note: string }): Mail {
  return {
    subject: `Autres dates demandées${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Autres dates demandées', preheader: o.note,
      body: bonjour(o.prenom) + P('Le client n’est pas disponible aux dates proposées.') + fiche(o.i)
        + P(`<b>Message du bureau :</b> ${esc(o.note)}`) + P('Proposez d’autres dates dans votre app.'),
      cta: { label: 'Proposer d’autres dates', url: o.lien } }),
    text: `Autres dates demandées\n${texte(o.i)}\nMessage du bureau : ${o.note}\n${o.lien}`,
  }
}

/** Le bureau lui a écrit dans la conversation du dossier */
export function mailMessageTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention }): Mail {
  return {
    subject: `Message du bureau${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Message du bureau', preheader: 'Répondez dans votre app.',
      body: bonjour(o.prenom) + P('Le bureau vous a écrit au sujet de cette intervention.') + fiche(o.i) + P('Lisez le message et répondez dans votre app.'),
      cta: { label: 'Lire le message', url: o.lien } }),
    text: `Message du bureau\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Conversation ouverte automatiquement 1 h avant l'intervention (26/11/2026), fermée 1 h après la fin prévue */
export function mailConversationTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention }): Mail {
  return {
    subject: `Conversation ouverte avec le bureau${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Conversation ouverte avec le bureau', preheader: 'Écrivez au bureau pendant l’intervention.',
      body: bonjour(o.prenom) + P('Votre intervention commence dans 1 heure. Si vous avez une question ou une remarque, écrivez au bureau dans la conversation du dossier, dans l’app. Elle reste ouverte pendant l’intervention et jusqu’à 1 heure après la fin.') + fiche(o.i),
      cta: { label: 'Ouvrir la conversation', url: o.lien } }),
    text: `Conversation ouverte avec le bureau\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Appel à facturation (01/12/2026, SQL 135) : l'intervention est faite, le technicien peut nous envoyer sa facture pour ce client */
export function mailFacturationTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; quand?: string | null
  /** 10/12/2026 (SQL 154) : montant attendu (contrat), hors colle */ montant?: number | null
  /** 10/12/2026 : délai de paiement du contrat (art. 10), en clair */ delai?: string | null }): Mail {
  // 10/12/2026 (SQL 154, demande du propriétaire) : « Appel à facturation : [plaque / dossier] — montant attendu X € (+ colle) »,
  // avec le rappel des mentions (immatriculation ou n° de dossier, colle sur une ligne distincte, 30 € HT max)
  const ref = referencePose({ plaque: o.i.plaque, numero: o.i.numero })
  const montant = o.montant != null && Number.isFinite(Number(o.montant)) ? euros(o.montant) : null
  const titre = `Appel à facturation : ${ref}${montant ? ` — montant attendu ${montant} (+ colle)` : ''}`
  const mentions = [
    `la référence : ${referenceFacture({ plaque: o.i.plaque, numero: o.i.numero, client: o.i.client })} (plaque, n° de dossier, nom et prénom du client) ;`,
    `la colle utilisée sur une ligne distincte, au prorata des millilitres utilisés (${COLLE_MAX_HT} € HT maximum par pose) ;`,
    'les mentions obligatoires d’une facture (numéro, date, vos coordonnées et SIRET, « TVA non applicable, art. 293 B du CGI » si vous êtes en franchise de TVA).',
  ]
  return {
    subject: titre,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Appel à facturation', preheader: montant ? `Montant attendu : ${montant} (+ colle)` : 'Envoyez-nous votre facture pour cette intervention.',
      body: bonjour(o.prenom) + P('<b>L’intervention est terminée : vous pouvez nous la facturer.</b>')
        + (montant ? P(`Montant attendu : <b>${esc(montant)}</b> (+ colle).`) : '') + fiche({ ...o.i, quand: o.quand ?? o.i.quand })
        + P('Sur votre facture (une facture par intervention), indiquez :') + `<ul style="margin:0 0 12px;padding-left:20px;font-size:15px;line-height:1.55">${mentions.map((m) => `<li>${esc(m)}</li>`).join('')}</ul>`
        + P('Déposez-la dans votre app (bouton <b>« Envoyer ma facture »</b> sur l’intervention), ou répondez à cet e-mail avec le PDF.') + (o.delai ? P(esc(o.delai)) : '') + P('Merci pour votre travail !'),
      cta: { label: 'Voir l’intervention', url: o.lien } }),
    text: `${titre}\n${texte({ ...o.i, quand: o.quand ?? o.i.quand })}\nSur votre facture :\n- ${mentions.join('\n- ')}\nDéposez-la dans votre app (« Envoyer ma facture ») ou répondez à cet e-mail avec le PDF.${o.delai ? `\n${o.delai}` : ''}\n${o.lien}`,
  }
}

/** 15/12/2026 (SQL 158) : la facture du technicien est payée (virement fait), avec la référence du virement */
export function mailFacturePayeeTech(o: { baseUrl: string; prenom?: string | null; lien: string; corps: string; ref: string }): Mail {
  return {
    subject: `Facture payée : ${o.ref}`.slice(0, 150),
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre facture est payée', preheader: o.corps.slice(0, 120),
      body: bonjour(o.prenom) + P(`<b>${esc(o.corps)}</b>`) + P('Merci pour votre travail !'), cta: { label: 'Ouvrir l’app', url: o.lien } }),
    text: `Votre facture est payée.\n${o.corps}\n${o.lien}`,
  }
}

/** Pose suspendue par le bureau (01/12/2026, SQL 133) : la raison, l'ancien rendez-vous ; plus besoin de se déplacer */
export function mailSuspendueTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; raison: string; note?: string | null; rdv?: string | null }): Mail {
  const phrase = `La pose est suspendue : ${o.raison}.`
  return {
    subject: `Pose suspendue${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Pose suspendue', preheader: phrase,
      body: bonjour(o.prenom) + P(`<b>${esc(phrase)}</b>`) + (o.rdv ? P(`Le rendez-vous du ${esc(o.rdv)} est annulé : ne vous déplacez pas.`) : '')
        + (o.note ? P(`<b>Message du bureau :</b> ${esc(o.note)}`) : '') + fiche(o.i) + P('Le bureau vous préviendra de la suite (nouvelle date ou annulation).'),
      cta: { label: 'Voir l’intervention', url: o.lien } }),
    text: `Pose suspendue : ${o.raison}${o.rdv ? `\nRendez-vous du ${o.rdv} annulé : ne vous déplacez pas.` : ''}${o.note ? `\nMessage du bureau : ${o.note}` : ''}\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Rappel photos (26/11/2026) : 1 h après le début du rendez-vous, puis 1 h après la fin prévue, avec ce qui manque */
export function mailPhotosTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; manque: string[]; relance: boolean }): Mail {
  const liste = o.manque.join(', ')
  const titre = o.relance ? 'Photos manquantes' : 'Pensez aux photos'
  const phrase = o.relance ? `Il manque encore ${o.manque.length > 1 ? 'les photos' : 'la photo'} : ${liste}. Ajoutez-${o.manque.length > 1 ? 'les' : 'la'} dans votre app.` : `N’oubliez pas les photos dans l’app (${vueTech(o.i.zone ?? zoneDossier({})).toLowerCase()}) : avant, pendant, après.`
  return {
    subject: `${titre}${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: titre, preheader: phrase,
      body: bonjour(o.prenom) + P(phrase) + fiche(o.i), cta: { label: 'Ajouter les photos', url: o.lien } }),
    text: `${titre}\n${phrase}\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Météo 2 h avant le rendez-vous (26/11/2026), toujours envoyée : beau temps → « tant mieux » ; pluie → prévoir un endroit au sec. */
export function mailMeteoTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; pluie: boolean; proba: number | null; mm: number | null; temp?: number | null }): Mail {
  const prev = [o.proba != null ? `${o.proba} % de risque de pluie` : '', o.mm ? `${String(o.mm).replace('.', ',')} mm prévus` : '', o.temp != null ? `${Math.round(o.temp)} °C` : ''].filter(Boolean).join(', ')
  const titre = o.pluie ? '🌧️ Attention, pluie prévue' : '☀️ Beau temps prévu'
  const phrase = o.pluie
    ? `Il ne va pas faire beau pendant l’intervention${prev ? ` (${prev})` : ''}. Prévoyez un endroit pour travailler au sec : parking couvert, garage, abri.`
    : `Pas de pluie prévue pendant l’intervention${prev ? ` (${prev})` : ''}. Bonne intervention !`
  return {
    subject: `${titre}${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: titre, preheader: phrase,
      body: bonjour(o.prenom) + P(phrase) + fiche(o.i) + (o.pluie ? P('Si besoin, appelez le client pour convenir d’un lieu abrité.') : ''), cta: { label: 'Voir l’intervention', url: o.lien } }),
    text: `${titre}\n${phrase}\n${texte(o.i)}\n${o.lien}`,
  }
}

/** Veille au soir (SQL 146) : la tournée de demain, la météo et la colle conseillée pour chaque pose. Un conseil, jamais une obligation. */
export function mailVeilleTech(o: { baseUrl: string; prenom?: string | null; lien: string; date: string; lignes: { heure: string; client: string; lieu: string; meteo: string; conseil: string; precautions: string[] }[] }): Mail {
  const d = new Date(`${o.date}T12:00:00Z`)
  const jour = new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', weekday: 'long', day: 'numeric', month: 'long' }).format(d)
  const titre = `Demain : ${o.lignes.length} pose${o.lignes.length > 1 ? 's' : ''}`
  const blocs = o.lignes.map((l) => `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 12px;border:1px solid #ECE3DE;border-radius:12px;border-collapse:separate"><tr><td style="padding:12px 14px">`
    + `<div style="font-size:15px;font-weight:700">${esc(l.heure)} · ${esc(l.client)}${l.lieu ? ` <span style="font-weight:400;color:#5E5955">(${esc(l.lieu)})</span>` : ''}</div>`
    + `<div style="font-size:14px;color:#5E5955;margin-top:4px">🌡️ ${esc(l.meteo)}</div>`
    + `<div style="font-size:14px;margin-top:6px">🧴 ${esc(l.conseil)}</div>`
    + (l.precautions.length ? `<ul style="margin:6px 0 0;padding-left:18px;font-size:13px;color:#5E5955">${l.precautions.map((p) => `<li>${esc(p)}</li>`).join('')}</ul>` : '')
    + '</td></tr></table>').join('')
  return {
    subject: `${titre} (${jour}) · météo et colle préconisée`,
    html: emailLayout({ baseUrl: o.baseUrl, title: titre, preheader: 'La météo de demain et la colle conseillée pour chaque pose.',
      body: bonjour(o.prenom) + P(`Voici votre tournée de ${esc(jour)}, avec la météo prévue et la colle que l’on vous préconise. Ce sont des préconisations : vous connaissez le terrain, c’est vous qui avez le dernier mot.`) + blocs,
      cta: { label: 'Ouvrir mon app', url: o.lien } }),
    text: `${titre} (${jour})\n${o.lignes.map((l) => `${l.heure} ${l.client} ${l.lieu ? `(${l.lieu})` : ''}\n${l.meteo}\n${l.conseil}`).join('\n\n')}\n${o.lien}`,
  }
}

/** 09/12/2026 (SQL 147) : pièces commandées / relance du matin « Avez-vous bien reçu les pièces ? » */
export function mailPiecesTech(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; relance: boolean }): Mail {
  const titre = o.relance ? 'Avez-vous bien reçu les pièces ?' : 'Pièces commandées'
  const phrase = o.relance ? 'Les pièces de ce client sont commandées. Si elles sont arrivées, dites-le-nous en un clic dans l’app : « J’ai bien reçu les pièces » (avec une photo si possible).'
    : 'Les pièces de ce client sont commandées. Dès qu’elles arrivent, touchez « J’ai bien reçu les pièces » dans l’app (une photo si possible).'
  return {
    subject: `${titre}${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: `📦 ${titre}`, preheader: phrase, body: bonjour(o.prenom) + P(phrase) + fiche(o.i), cta: { label: 'J’ai bien reçu les pièces', url: o.lien } }),
    text: `${titre}\n${phrase}\n${texte(o.i)}\n${o.lien}`,
  }
}

/** 09/12/2026 (SQL 148) : moteur de rendez-vous, question au technicien ou au calibreur (« Possible ? Oui / Non » dans l'app) */
export function mailRdvQuestion(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; titre: string; phrase: string; lignes: string[]; boutons?: { libelle: string; url: string }[] }): Mail {
  // SQL 149 : un bouton « Répondre » sous chaque créneau, qui marche sans l'app (page Oui / Non)
  const liste = o.boutons?.length
    ? o.boutons.map((b) => `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:0 0 10px;border:1px solid #ECE3DE;border-radius:12px;border-collapse:separate"><tr><td style="padding:12px 14px;font-size:15px;font-weight:700">${esc(b.libelle)}</td><td style="padding:10px 12px;text-align:right"><a href="${esc(b.url)}" style="display:inline-block;padding:10px 16px;border-radius:10px;background:#15803D;color:#fff;font-weight:700;text-decoration:none">Répondre : Oui / Non</a></td></tr></table>`).join('')
    : `<ul style="margin:0 0 14px;padding-left:20px;font-size:15px;line-height:1.6">${o.lignes.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>`
  return {
    subject: `${o.titre}${resume(o.i) ? ` : ${resume(o.i)}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: o.titre, preheader: o.phrase,
      body: bonjour(o.prenom) + P(o.phrase) + liste + fiche(o.i)
        + P(o.boutons?.length ? 'Vous pouvez aussi répondre dans votre app, ou y proposer une autre date. <b>C’est nous qui confirmons ensuite le rendez-vous</b> : vous recevrez « Calibrage confirmé ».' : 'Répondez en un clic dans votre app : <b>Oui</b> ou <b>Non</b> pour chaque créneau, ou proposez une autre date.')
        + P('<span style="color:#5E5955;font-size:13px">Plusieurs personnes de votre équipe peuvent recevoir ce message : la première réponse compte. Si un collègue a déjà répondu, l’app vous l’indique et il n’y a rien à faire.</span>'),
      cta: { label: 'Répondre', url: o.lien } }),
    text: `${o.titre}\n${o.phrase}\n${o.boutons?.length ? o.boutons.map((b) => `${b.libelle} : ${b.url}`).join('\n') : o.lignes.join('\n')}\n${texte(o.i)}\n${o.lien}`,
  }
}

// ===================== Calibreur =====================

/** Création dans Équipe : le lien de son espace et son code */
export function mailLienCalibreur(o: { baseUrl: string; prenom?: string | null; lien: string; code: string }): Mail {
  // 02/12/2026 : « votre application est prête », lien + code + installation iPhone / Android + notifications
  return {
    subject: 'Votre application calibreur Eco Habitat est prête',
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre application est prête', preheader: `Votre lien et votre code d’accès : ${o.code}`,
      body: bonjour(o.prenom) + P('Votre application Eco Habitat est prête. Vous y recevez chaque nouveau client à calibrer (nom, date, véhicule, avis d’impôt) et vous y déposez vos rapports de calibrage.')
        + P(`Votre code d’accès : <b style="font-size:22px;letter-spacing:4px">${esc(o.code)}</b>`)
        + P('<b>Installez-la sur votre téléphone (1 minute) :</b>')
        + P('<b>Sur iPhone</b> : ouvrez le lien ci-dessous <b>avec Safari</b>, touchez <b>⋯</b> ou le bouton <b>Partager</b> (le carré avec la flèche vers le haut), puis <b>« Sur l’écran d’accueil »</b> → <b>Ajouter</b>.')
        + P('<b>Sur Android</b> : ouvrez le lien avec Chrome, touchez le menu <b>⋮</b> en haut à droite, puis <b>« Installer l’application »</b> (ou « Ajouter à l’écran d’accueil »).')
        + P('Ensuite : ouvrez l’app depuis sa nouvelle <b>icône</b>, entrez le code, puis touchez <b>« Activer les notifications »</b> et <b>Autoriser</b>. Vous serez prévenu à chaque nouveau client.')
        + P('Chaque client vous est aussi envoyé par e-mail, avec la date du rendez-vous. Après le calibrage, déposez le rapport sur le client dans l’app.'),
      cta: { label: 'Ouvrir mon application', url: o.lien },
      note: 'Gardez cet e-mail : le lien et le code ne changent jamais.' }),
    text: `Votre application calibreur Eco Habitat est prête.\nLien : ${o.lien}\nCode d'accès : ${o.code}\n\nInstallation :\n- iPhone : ouvrez le lien avec Safari, touchez Partager (carré avec la flèche) puis « Sur l'écran d'accueil » → Ajouter.\n- Android : ouvrez le lien avec Chrome, menu ⋮ → « Installer l'application ».\nOuvrez l'app depuis l'icône, entrez le code, puis « Activer les notifications ».`,
  }
}

/** Nouvelle intervention à calibrer */
export function mailNouvelleCalibreur(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention; confirmer?: string; confirme?: boolean }): Mail {
  // 09/12/2026 (SQL 147) : gros bouton « Confirmer la date d'intervention », qui marche sans l'app installée
  const bouton = o.confirmer ? `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 16px"><tr><td style="border-radius:12px;background:#15803D"><a href="${esc(o.confirmer)}" style="display:inline-block;padding:14px 22px;color:#fff;font-weight:700;font-size:16px;text-decoration:none">✅ Confirmer la date d’intervention</a></td></tr></table>` : ''
  return {
    subject: o.confirme ? `✅ Calibrage confirmé${o.i.quand ? ` : ${o.i.quand}` : ''}${o.i.client ? ` · ${o.i.client}` : ''}` : `Nouveau client à calibrer${o.i.client ? ` : ${o.i.client}` : ''}${o.i.quand ? ` · ${o.i.quand}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: o.confirme ? '✅ Calibrage confirmé' : 'Nouveau client à calibrer', preheader: [o.i.client, o.i.plaque, o.i.quand].filter(Boolean).join(' · '),
      body: bonjour(o.prenom) + P(o.confirme ? `<b>Le rendez-vous est confirmé</b> : calibrage le <b>${esc(o.i.quand ?? '')}</b>, juste après la pose du pare-brise.` : `<b>Attention, nouvelle intervention : calibrage à faire</b>${o.i.quand ? `, le <b>${esc(o.i.quand)}</b>` : ''}.`) + fiche(o.i)
        + (o.confirmer ? P('Merci de <b>confirmer la date</b> en touchant le bouton (pas besoin de l’app) :') + bouton
          + P('<span style="color:#5E5955;font-size:13px">Si un collègue a déjà confirmé (par e-mail ou dans l’app), la page vous l’indique : rien d’autre à faire.</span>') : '')
        + P('<b>Ce qu’il faut faire :</b>')
        + P('1. Ouvrez votre espace (bouton ci-dessous) : le client y est, avec toutes les infos du véhicule (plaque, modèle, année, n° de série, avis d’impôt).')
        + P(`2. Faites le calibrage${o.i.quand ? ` le ${esc(o.i.quand)}` : ''}.`)
        + P('3. <b>Déposez le rapport de calibrage</b> (PDF ou photo) sur le client dans votre espace : glissez le fichier dessus, ou touchez « Déposer le rapport ». Vous pouvez aussi répondre à notre e-mail de suivi en le joignant.')
        + P('<b>Pour être prévenu sur votre téléphone</b> : ouvrez le lien sur le téléphone, puis installez l’app sur l’écran d’accueil. iPhone : dans Safari, touchez ⋯ ou Partager (⬆️) → « Sur l’écran d’accueil » → Ajouter. Android : menu ⋮ → « Installer l’application ». Ouvrez ensuite l’app depuis son icône et touchez « Activer les notifications ».'),
      cta: { label: 'Voir le client', url: o.lien },
      note: '15 minutes après l’heure du calibrage, si le rapport n’est pas encore déposé, nous vous le redemandons par e-mail.' }),
    text: `Nouvelle intervention : calibrage à faire${o.i.client ? ` : ${o.i.client}` : ''}\n${texte(o.i)}${o.confirmer ? `\n\nConfirmez la date d'intervention : ${o.confirmer}` : ''}\n\nCe qu'il faut faire :\n1. Ouvrez votre espace : ${o.lien}\n2. Faites le calibrage${o.i.quand ? ` le ${o.i.quand}` : ''}.\n3. Déposez le rapport de calibrage sur le client dans votre espace (ou répondez à notre e-mail de suivi avec le PDF).\n\nNotifications : installez l'app sur l'écran d'accueil (iPhone : Safari → Partager → Sur l'écran d'accueil ; Android : menu ⋮ → Installer l'application), ouvrez-la depuis l'icône, puis « Activer les notifications ».`,
  }
}

/** 15 minutes après l'heure prévue : le rapport de calibrage, en réponse à ce mail (PDF joint) ou déposé dans son espace */
export function mailRapportCalibreur(o: { baseUrl: string; prenom?: string | null; lien: string; i: Intervention }): Mail {
  return {
    subject: `Rapport de calibrage${o.i.plaque ? ` · ${o.i.plaque}` : ''}${o.i.numero ? ` · ${o.i.numero}` : ''}`,
    html: emailLayout({ baseUrl: o.baseUrl, title: 'Votre rapport de calibrage', preheader: 'Répondez à ce mail en joignant le PDF.',
      body: bonjour(o.prenom) + P('L’intervention ci-dessous était prévue il y a quelques minutes.') + fiche(o.i)
        + P('<b>Répondez simplement à ce mail en joignant le rapport de calibrage en PDF.</b> C’est tout.')
        + P('Vous pouvez aussi le déposer dans votre espace.'),
      cta: { label: 'Déposer le rapport', url: o.lien } }),
    text: `Rapport de calibrage\n${texte(o.i)}\nRépondez à ce mail en joignant le rapport en PDF, ou déposez-le ici : ${o.lien}`,
  }
}
