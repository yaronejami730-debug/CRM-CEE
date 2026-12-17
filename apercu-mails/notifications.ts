// Inventaire local de TOUTES les notifications, par rôle (26/11/2026). Les textes viennent du vrai code des fonctions :
// modifier un texte l'affiche ici aussitôt. Rien n'est envoyé.
import * as L from '../supabase/functions/send-client-link/lib.ts'
import { buildRelanceSms, DELAIS_H } from '../supabase/functions/relance-lien/lib.ts'
import { STOP_MENTION } from '../supabase/functions/_shared/sms.ts'
import { smsLieu, messageAlerte } from '../supabase/functions/_shared/meteo.ts'
import { habiller, type TypeAlerte } from '../supabase/functions/_shared/alerte-texte.ts'
import { resumeEvenements, type Evenement } from '../supabase/functions/_shared/etapes.ts'
import { smsAnnonce, mailAnnonce, smsConfirmation, mailConfirmationRdv } from '../supabase/functions/_shared/annonce-rdv.ts'
import { mailConfirmation, mailRappel } from '../supabase/functions/_shared/rappel-temps.ts'
import { smsCalibreur, smsTechnicien, texteConfirmee, texteNouvelle, texteRedemande } from '../supabase/functions/technicien/lib.ts'

type Canal = 'push' | 'email' | 'sms'
interface Notif { quand: string; canaux: Canal[]; titre?: string; texte: string; sms?: string; mail?: string; note?: string; ancien?: boolean }
const B = location.origin, lien = 'https://www.expressparebrise.io/c/exemple', lienT = 'https://www.expressparebrise.io/tech/exemple/', lienC = 'https://www.expressparebrise.io/calibreur/exemple/'
const R = { client: 'Julie Dupont', ville: 'Saint-Ouen-l’Aumône', vitrage: 'pare_brise' }
const debut = new Date('2026-11-27T10:00:00')
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

// Ce que voit le bureau : titre « Nom du client · Type », texte + dossier + heure
const bureau = (type: TypeAlerte, texte: string) => habiller(type, texte, 'Julie Dupont', 'D-26-0057', new Date('2026-11-26T14:32:00'))
const evt = (quoi: string, avant: string | null, apres: string | null) => { const r = resumeEvenements([{ quoi, avant, apres } as Evenement]); return bureau(r.type, r.texte) }
const ev = (quand: string, e: { titre: string; corps: string }, note?: string): Notif => ({ quand, canaux: ['push'], titre: e.titre, texte: e.corps, note })

const ROLES: { role: string; qui: string; liste: Notif[] }[] = [
  { role: 'Client', qui: 'Le client (e-mail + SMS du dossier)', liste: [
    { quand: 'Clic « Envoyer le lien » (ou dossier créé par le lien /saisie)', canaux: ['email', 'sms'], titre: L.buildEmail({ prenom: 'Julie', link: lien, expires: new Date(), baseUrl: B }).subject, texte: 'Mail avec le bouton vers son portail sécurisé.', sms: L.buildSms({ link: lien }), mail: 'mail3' },
    { quand: 'Bureau demande un autre document', canaux: ['email'], titre: L.buildEmail({ prenom: 'Julie', link: lien, expires: new Date(), baseUrl: B, motif: 'document', message: '…' }).subject, texte: 'Mail avec le document demandé et le lien.', mail: 'mail3d' },
    { quand: 'Bureau : « Refaire la photo »', canaux: ['email'], titre: L.buildEmail({ prenom: 'Julie', link: lien, expires: new Date(), baseUrl: B, motif: 'refaire', message: '…' }).subject, texte: 'Mail avec la raison et le lien.', mail: 'mail3r' },
    { quand: 'E-mail du client corrigé par le bureau', canaux: ['email'], titre: L.buildEmail({ prenom: 'Julie', link: lien, expires: new Date(), baseUrl: B, motif: 'email_modifie' }).subject, texte: 'Mail avec le lien, à la nouvelle adresse.', mail: 'mail3e' },
    ...DELAIS_H.map((h, i): Notif => ({ quand: `Relance ${i + 1} · J+${h / 24} après le lien (8 h–21 h), SEULEMENT s’il manque la carte grise ou l’attestation`, canaux: ['email', 'sms'], titre: i + 1 === DELAIS_H.length ? 'Dernier rappel' : 'Votre dossier attend vos informations', texte: 'Mail listant ce qui manque, avec le lien.', sms: buildRelanceSms({ etape: i + 1, manquants: ['carte_grise', 'attestation'] }) })),
    { quand: 'Client clique « Enregistrer ma déclaration »', canaux: ['email'], titre: L.buildDeclaredEmail({ prenom: 'Julie', numero: 'D-26-0057', suiviLink: B, baseUrl: B }).subject, texte: 'Mail de confirmation avec le numéro de dossier.', mail: 'mail4' },
    { quand: 'Bureau programme un rappel téléphonique', canaux: ['email'], titre: mailConfirmation({ prenom: 'Julie', quand: debut, baseUrl: B }).subject, texte: 'Mail : « nous vous appelons le … ».' },
    { quand: '15 min avant le rappel téléphonique', canaux: ['email'], titre: mailRappel({ prenom: 'Julie', quand: debut, baseUrl: B }).subject, texte: 'Mail : « nous vous appelons à … ».' },
    { quand: 'Toutes les pièces validées par le bureau', canaux: ['email'], titre: 'Express Pare-Brise : vos documents ont bien été vérifiés', texte: 'Bonjour Julie,\nVos documents ont bien été vérifiés. Votre demande est prise en charge.', note: 'Une seule fois par dossier. E-mail seulement (plus de SMS).' },
    { quand: '1 h après que la date est fixée (le bureau valide une des 3 dates du technicien, ou met la date à la main)', canaux: ['sms', 'email'], titre: mailConfirmationRdv({ baseUrl: B, prenom: 'Julie', date: '2026-11-27', heure: '10:00', adresse: '40 avenue Lamartine, 95550 Bessancourt' }).subject, texte: 'Mail : date, adresse, véhicule ; le technicien appellera pour le lieu exact.', sms: smsConfirmation({ prenom: 'Julie', date: '2026-11-27', heure: '10:00', adresse: '40 avenue Lamartine, 95550 Bessancourt' }), note: 'Pas envoyé si l’annonce de la veille / du jour part déjà (pas de doublon).' },
    { quand: 'Rendez-vous le MATIN (avant 12 h) : la veille à 18 h', canaux: ['sms', 'email'], titre: mailAnnonce({ baseUrl: B, prenom: 'Julie', heure: '10:00' }).subject, texte: mailAnnonce({ baseUrl: B, prenom: 'Julie', heure: '10:00' }).text, sms: smsAnnonce({ prenom: 'Julie', heure: '10:00' }) },
    { quand: 'Rendez-vous l’APRÈS-MIDI (12 h et après) : le jour même à 9 h', canaux: ['sms', 'email'], titre: mailAnnonce({ baseUrl: B, prenom: 'Julie', heure: '14:00' }).subject, texte: mailAnnonce({ baseUrl: B, prenom: 'Julie', heure: '14:00' }).text, sms: smsAnnonce({ prenom: 'Julie', heure: '14:00' }) },
    { quand: 'Code pour voir le suivi de son dossier (à sa demande)', canaux: ['email'], titre: L.buildOtpEmail({ prenom: 'Julie', code: '482913', baseUrl: B }).subject, texte: 'Mail avec un code à 6 chiffres.', mail: 'otp' },
  ] },
  { role: 'Bureau', qui: 'Le bureau : notification seulement (plus aucun e-mail depuis le 26/11), sur les téléphones qui ont installé l’app /saisie. Plusieurs événements du même dossier dans la même minute = une seule notification.', liste: [
    ev('Nouveau dossier créé', evt('creation', null, 'D-26-0057')),
        ev('Lien envoyé au client', evt('lien_envoye', null, 'email+sms')),
    ev('Le client ouvre son lien', evt('lien_ouvert', null, null)),
    ev('Le client choisit WhatsApp', evt('whatsapp', null, null)),
    ev('Le client envoie une photo', evt('photo', 'client', 'Carte grise')),
    ev('Document reçu', evt('document', null, 'attestation')),
    ev('Le client termine sa déclaration', evt('declaration', null, null)),
    ev('Message dans la messagerie du dossier (client, technicien ou équipe)', evt('message', 'Omar Azzou', 'Je serai là à 10 h, le client peut-il laisser la voiture dehors ?')),
    ev('Appel Ringover terminé', evt('appel', null, 'Appel sortant · 3 min · Julie Dupont')),
    ev('Changement d’étape (automatique ou à la main)', evt('etape', 'attente_documents', 'attente_verif')),
    ev('Rendez-vous fixé ou changé', evt('rdv', null, 'vendredi 27/11 à 10:00')),
    ev('Le technicien propose ses dates', evt('creneaux', 'Omar Azzou', 'jeu. 26/11 9 h, ven. 27/11 10 h')),
    ev('Photo du technicien', evt('photo_tech', 'Omar Azzou', 'Après')),
    ev('Calibrage : rapport reçu', evt('calibrage', null, 'rapport reçu')),
    ev('Rappel programmé', evt('rappel', 'Sarah', '27/11 à 10:00')),
    { ...ev('Le client reçoit un rappel (J+1, J+2, J+4) parce qu’il manque la carte grise ou l’attestation', bureau('relance', 'Rappel envoyé par SMS et e-mail : le client doit encore envoyer la carte grise.')), canaux: ['push'] },
    { ...ev('Dernier rappel (J+7) : le client n’a toujours rien envoyé', bureau('relance', 'Le client n’a toujours pas envoyé la carte grise. On ne lui écrit plus : appelez-le.')), canaux: ['push'] },
    ev('15 min avant un rappel téléphonique', bureau('rappel', 'À rappeler à 10 h au 06 12 34 56 78.')),
    { quand: 'Météo du rendez-vous bascule (pluie ↔ beau)', canaux: ['email', 'sms'], titre: 'Météo du rendez-vous : D-26-0057', texte: messageAlerte({ numero: 'D-26-0057', plaque: 'CR-200-ZD', date: '2026-11-27', sens: 'pluie', probaMax: 70, pluieMm: 2.1, parkings: ['Parking Gare'], parkingActuel: false } as Parameters<typeof messageAlerte>[0]) },
  ] },
  { role: 'Technicien', qui: 'Le technicien (interne ou partenaire), WEB APP technicien /tech (pas l’app native iPhone/Android) : notification + e-mail, plus de SMS (sauf le tout premier lien et code).', liste: [
    { quand: 'Ajouté dans Équipe (« Envoyer son lien et son code »)', canaux: ['email', 'sms'], titre: 'Votre app technicien', texte: 'Mail avec son lien et son code.', sms: smsTechnicien('lien', { lien: lienT, code: '2600' }), mail: 'tlien' },
    { quand: 'Bureau : « Envoyer au technicien » (sans date)', canaux: ['push', 'email'], ...pt(texteNouvelle(R)), mail: 'tnouv' },
    { quand: 'Bureau valide une de ses dates, OU dossier avec technicien + date + heure (et à chaque changement de date)', canaux: ['push', 'email'], ...pt(texteConfirmee(R, debut)), mail: 'tconf' },
    { quand: '1 h après le début du rendez-vous (ex. RDV 14 h → 15 h), s’il manque des photos', canaux: ['push', 'email'], titre: '📸 Pensez aux photos', texte: 'Omar, n’oubliez pas de prendre les photos : de face avec la plaque, avant, pendant, après.' },
    { quand: '1 h après la fin prévue (RDV 14 h + 2 h → 17 h), s’il manque encore des photos', canaux: ['push', 'email'], titre: '📸 Photos manquantes', texte: 'Omar, il manque les photos avant, après. Ajoutez-les dans l’app.', note: 'La liste dit exactement quelles photos manquent.' },
    { quand: '2 h avant le rendez-vous, TOUJOURS : météo à l’adresse de l’intervention, sur le créneau RDV → +2 h', canaux: ['push', 'email'], titre: '☀️ Beau temps prévu  /  🌧️ Attention, pluie prévue', texte: 'Beau : « Pas de pluie prévue pour l’intervention de 14 h. Bonne intervention ! »\nPluie : « Il ne va pas faire beau pour l’intervention de 14 h. Prévoyez un endroit au sec (parking couvert, garage, abri). »' },
    { quand: 'Bureau : « Aucune date ne convient »', canaux: ['push', 'email'], ...pt(texteRedemande(R, 'Le client préfère le matin.')), mail: 'tautre' },
    { quand: 'Bureau l’ajoute à la messagerie du dossier', canaux: ['push', 'email'], titre: 'Message du bureau', texte: 'Julie Dupont : le bureau vous écrit. Répondez dans l’app.', mail: 'tmsg' },
    { quand: 'Nouveau message du bureau dans la messagerie', canaux: ['push', 'email'], titre: 'Message du bureau', texte: 'Julie Dupont : nouveau message.', mail: 'tmsg' },
  ] },
  { role: 'Calibreur', qui: 'Le calibreur (un lien par entreprise), app /calibreur : même règle que le technicien : notification + e-mail.', liste: [
    { quand: 'Ajouté dans Équipe', canaux: ['email', 'sms'], titre: 'Votre espace calibreur', texte: 'Mail avec son lien et son code.', sms: smsCalibreur('lien', { lien: lienC, code: '2600' }), mail: 'clien' },
    { quand: 'Bureau envoie le véhicule au calibreur', canaux: ['push', 'email'], titre: 'Nouveau véhicule à calibrer', texte: 'CR-200-ZD · ven. 27/11 à 14 h', mail: 'cnouv' },
    { quand: '15 min après l’heure prévue, si pas de rapport', canaux: ['push', 'email'], titre: 'Rapport de calibrage', texte: 'Envoyez le rapport PDF : répondez au mail ou déposez-le dans l’app.', mail: 'crapp' },
  ] },
]
function pt(t: { titre: string; corps: string }) { return { titre: t.titre, texte: t.corps } }

const PILL: Record<Canal, string> = { push: '🔔 Notification', email: '✉️ E-mail', sms: '💬 SMS' }
document.getElementById('app')!.innerHTML = `<div class="wrap">
  <header><h1>Toutes les notifications, par rôle</h1><p class="muted">Aperçu local, rien n’est envoyé. Les textes viennent du code. Exemple : Julie Dupont, dossier D-26-0057, technicien Omar.</p>
  <nav class="nr-nav">${ROLES.map((r) => `<a href="#${r.role}">${r.role} <b>${r.liste.length}</b></a>`).join('')}</nav></header>
  ${ROLES.map((r) => `<section id="${r.role}"><h2>${r.role} <span class="muted">· ${r.liste.length} notifications</span></h2><p class="muted">${esc(r.qui)}</p>
    <table class="nr"><thead><tr><th>#</th><th>Quand</th><th>Par</th><th>Ce que la personne reçoit</th></tr></thead><tbody>
    ${r.liste.map((n, i) => `<tr><td class="nr-i">${i + 1}</td><td>${esc(n.quand)}${n.note ? `<div class="muted small">${esc(n.note)}</div>` : ''}</td>
      <td>${n.canaux.map((c) => `<span class="nr-c ${c}">${PILL[c]}</span>`).join('')}</td>
      <td>${n.titre ? `<b>${esc(n.titre)}</b>` : ''}${n.texte ? `<div class="nr-t">${esc(n.texte).replace(/\n/g, '<br>')}</div>` : ''}${n.sms ? `<div class="bubble nr-sms">${esc(n.sms)}</div>` : ''}${n.mail ? `<a class="nr-voir" href="./index.html?m=${n.mail}" target="_blank">Voir le mail →</a>` : ''}</td></tr>`).join('')}
    </tbody></table></section>`).join('')}
</div>`
