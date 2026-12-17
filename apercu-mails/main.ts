// Aperçu local des mails et SMS d'Express Pare-Brise. Les textes viennent du vrai code des fonctions : modifier un texte l'affiche ici aussitôt.
import * as L from '../supabase/functions/send-client-link/lib.ts'
import { buildWelcomeLinkEmail } from '../supabase/functions/admin-users/lib.ts'
import { buildResetEmail } from '../supabase/functions/send-password-reset/lib.ts'
import { buildRelanceBureauEmail, buildRelanceEmail, buildRelanceSms, DELAIS_H, DERNIERE, piecesClient } from '../supabase/functions/relance-lien/lib.ts'
import { smsText } from '../supabase/functions/_shared/otp.ts'
import { smsDocumentsVerifies, STOP_MENTION } from '../supabase/functions/_shared/sms.ts'
import { smsLieu, messageAlerte } from '../supabase/functions/_shared/meteo.ts'
import * as E from '../supabase/functions/_shared/mails-equipe.ts'
import { smsTechnicien } from '../supabase/functions/technicien/lib.ts'

const B = location.origin, link = 'https://www.expressparebrise.io/c/exemple-de-lien', exp = new Date(Date.now() + 7 * 86400_000)
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
type Etat = 'ok' | 'new' | 'wait'
const LBL: Record<Etat, string> = { ok: 'En ligne', new: 'Prêt, pas activé', wait: 'Désactivé' }

// ---------- Simulateur des relances : ce que le client a fait sur son lien sécurisé ----------
const PIECES = [
  ['carte_grise', 'Carte grise'], ['attestation', 'Attestation d’assurance'], ['photo_gros_plan', 'Photo 1 · gros plan de l’impact'],
  ['photo_plan_large', 'Photo 2 · plan large'], ['photo_interieur', 'Photo 3 · intérieur'],
] as const
const sim: { etat: Record<string, 'recu' | 'manquant' | 'refaire'>; date: boolean; declare: boolean; etape: number } = {
  etat: Object.fromEntries(PIECES.map(([c]) => [c, 'manquant'])), date: false, declare: false, etape: 1,
}
const manquants = () => [
  ...PIECES.filter(([c]) => sim.etat[c] !== 'recu').map(([c]) => (sim.etat[c] === 'refaire' ? `${c}:refaire` : c)),
  ...(sim.date ? [] : ['date_sinistre']), ...(sim.declare ? [] : ['declaration']),
]

function rendreSim() {
  const tout = manquants(), m = piecesClient(tout), stop = m.length === 0
  const mail = buildRelanceEmail({ etape: sim.etape, prenom: 'Léo', link, expires: exp, baseUrl: B, manquants: m })
  const bureau = buildRelanceBureauEmail({ etape: sim.etape, numero: 'D-26-0025', plaque: 'IJ-987-KL', prenom: 'Léo', nom: 'Roux', email: 'leo.roux@exemple.fr', telephone: '06 12 34 56 78', manquants: m, canaux: 'email+sms', crmUrl: B + '/crm/dossiers/x', baseUrl: B })
  document.getElementById('verdict')!.outerHTML = `<p id="verdict" class="verdict ${stop ? 'stop' : 'go'}">${stop ? (tout.length ? '✓ Carte grise et attestation reçues : le client n’est plus relancé. Le bureau reçoit une notification (J+2 et J+4) pour ce qui manque encore.' : '✓ Dossier complet : plus aucune relance.') : `Relance ${sim.etape}/${DERNIERE} envoyée ${DELAIS_H[sim.etape - 1]} h après le lien. Il manque ${m.length} élément${m.length > 1 ? 's' : ''}.`}</p>`
  document.getElementById('simOut')!.hidden = stop
  if (stop) return
  ;(document.getElementById('simMail') as HTMLIFrameElement).srcdoc = mail.html
  ;(document.getElementById('simBureau') as HTMLIFrameElement).srcdoc = bureau.html
  document.getElementById('simObj')!.textContent = mail.subject
  document.getElementById('simSms')!.textContent = buildRelanceSms({ etape: sim.etape, manquants: m })
}

// ---------- Tous les mails ----------
const lienT = 'https://www.expressparebrise.io/tech/exemple-de-lien/', lienC = 'https://www.expressparebrise.io/calibreur/exemple-de-lien/'
const I = { numero: 'D-26-0025', client: 'Léo Roux', ville: 'Saint-Mandé', adresse: '3 rue Eugénie Ringuet, 94160 Saint-Mandé', vehicule: 'Peugeot 3008', plaque: 'IJ-987-KL', vitrage: 'pare-brise', quand: 'jeudi 26 novembre à 9 h' }
const mails: { id: string; g: string; nom: string; quand: string; etat: Etat; mail: () => L.Mail }[] = [
  { id: 'mail3', g: 'Client', nom: 'Mail 3 : lien du portail', quand: 'Clic « Envoyer le lien »', etat: 'ok', mail: () => L.buildEmail({ prenom: 'Léo', link, expires: exp, baseUrl: B }) },
  { id: 'mail3e', g: 'Client', nom: 'Mail 3 : e-mail modifié', quand: 'E-mail du client corrigé', etat: 'ok', mail: () => L.buildEmail({ prenom: 'Léo', link, expires: exp, baseUrl: B, motif: 'email_modifie' }) },
  { id: 'mail3d', g: 'Client', nom: 'Mail 3 : autre document demandé', quand: 'Clic « Demander un autre document »', etat: 'ok', mail: () => L.buildEmail({ prenom: 'Léo', link, expires: exp, baseUrl: B, motif: 'document', message: 'Merci d’envoyer le verso de la carte grise.' }) },
  { id: 'mail3r', g: 'Client', nom: 'Mail 3 : photo à refaire', quand: 'Clic « Refaire la photo »', etat: 'ok', mail: () => L.buildEmail({ prenom: 'Léo', link, expires: exp, baseUrl: B, motif: 'refaire', message: 'La photo de l’attestation est floue.' }) },
  { id: 'mail4', g: 'Client', nom: 'Mail 4 : dossier enregistré', quand: 'Clic « Enregistrer ma déclaration »', etat: 'ok', mail: () => L.buildDeclaredEmail({ prenom: 'Léo', numero: 'D-26-0025', suiviLink: B + '/s/exemple', baseUrl: B }) },
  { id: 'otp', g: 'Client', nom: 'Code de vérification du suivi', quand: 'À la demande', etat: 'new', mail: () => L.buildOtpEmail({ prenom: 'Léo', code: '482913', baseUrl: B }) },
  { id: 'tlien', g: 'Technicien (interne et partenaire)', nom: 'Son lien et son code', quand: 'Ajouté dans Équipe', etat: 'ok', mail: () => E.mailLienTech({ baseUrl: B, prenom: 'Karim', lien: lienT, code: '2600' }) },
  { id: 'tnouv', g: 'Technicien (interne et partenaire)', nom: 'Nouvelle intervention : proposez vos dates', quand: 'Bureau : « Envoyer au technicien »', etat: 'ok', mail: () => E.mailNouvelleTech({ baseUrl: B, prenom: 'Karim', lien: lienT, i: { ...I, quand: null } }) },
  { id: 'tconf', g: 'Technicien (interne et partenaire)', nom: 'Intervention confirmée', quand: 'Bureau : « Valider » une date', etat: 'ok', mail: () => E.mailConfirmeeTech({ baseUrl: B, prenom: 'Karim', lien: lienT, i: I }) },
  { id: 'tautre', g: 'Technicien (interne et partenaire)', nom: 'Autres dates demandées', quand: 'Bureau : « Aucune date ne convient »', etat: 'ok', mail: () => E.mailAutresDatesTech({ baseUrl: B, prenom: 'Karim', lien: lienT, i: { ...I, quand: null }, note: 'Le client est plutôt disponible le samedi matin.' }) },
  { id: 'tmsg', g: 'Technicien (interne et partenaire)', nom: 'Message du bureau', quand: 'Bureau écrit dans Messages', etat: 'ok', mail: () => E.mailMessageTech({ baseUrl: B, prenom: 'Karim', lien: lienT, i: I }) },
  { id: 'clien', g: 'Calibreur', nom: 'Son lien et son code', quand: 'Ajouté dans Équipe', etat: 'ok', mail: () => E.mailLienCalibreur({ baseUrl: B, prenom: 'Sami', lien: lienC, code: '2600' }) },
  { id: 'cnouv', g: 'Calibreur', nom: 'Nouvelle intervention à calibrer', quand: 'Bureau envoie le véhicule au calibreur', etat: 'ok', mail: () => E.mailNouvelleCalibreur({ baseUrl: B, prenom: 'Sami', lien: lienC, i: I }) },
  { id: 'crapp', g: 'Calibreur', nom: 'Rapport de calibrage (PDF en réponse)', quand: '15 min après l’heure prévue', etat: 'ok', mail: () => E.mailRapportCalibreur({ baseUrl: B, prenom: 'Sami', lien: lienC, i: I }) },
  { id: 'welcome', g: 'Comptes', nom: 'Bienvenue, créez votre mot de passe', quand: 'Création d’un compte', etat: 'ok', mail: () => buildWelcomeLinkEmail({ nom: 'Karim Benali', email: 'karim@exemple.fr', link: B + '/reset-password#exemple', baseUrl: B, roleLabel: 'Technicien' }) },
  { id: 'reset', g: 'Comptes', nom: 'Réinitialisation du mot de passe', quand: 'Mot de passe oublié', etat: 'ok', mail: () => buildResetEmail({ link: B + '/reset-password#exemple', baseUrl: B }) },
]
const sms: { nom: string; quand: string; etat: Etat; texte: () => string }[] = [
  { nom: 'Lien du portail', quand: 'Avec le mail du lien, automatique', etat: 'ok', texte: () => L.buildSms({ link }) },
  { nom: 'Code de vérification', quand: 'À la demande', etat: 'new', texte: () => smsText('482913') },
  { nom: 'Lieu du rendez-vous', quand: 'Veille 18 h, après validation équipe', etat: 'ok', texte: () => smsLieu({ prenom: 'Léo', date: '2026-11-24', debut: '09:00', fin: '12:00', lieu: '12 rue des Lilas, Lyon', parking: false }) + ' ' + STOP_MENTION },
  { nom: 'Lieu du rendez-vous (parking couvert)', quand: 'Veille 18 h, pluie prévue', etat: 'ok', texte: () => smsLieu({ prenom: 'Léo', date: '2026-11-24', debut: '09:00', fin: '12:00', lieu: 'Parking Part-Dieu, niveau -1', parking: true }) + ' ' + STOP_MENTION },
  { nom: 'Alerte équipe : pluie', quand: 'Verdict météo change (interne)', etat: 'new', texte: () => messageAlerte({ numero: 'D-26-0025', plaque: 'IJ-987-KL', date: '2026-11-24', sens: 'pluie', probaMax: 70, pluieMm: 2.1, parkings: ['Parking Part-Dieu', 'Parking Bellecour'] }) },
  { nom: 'Alerte équipe : temps favorable', quand: 'Verdict météo change (interne)', etat: 'new', texte: () => messageAlerte({ numero: 'D-26-0025', plaque: 'IJ-987-KL', date: '2026-11-24', sens: 'favorable', probaMax: 10, pluieMm: 0, parkings: [], parkingActuel: 'Parking Part-Dieu' }) },
  ...DELAIS_H.map((h, i) => ({ nom: `Relance ${i + 1} (J+${h / 24})`, quand: 'Pièces manquantes, 8 h–21 h', etat: 'ok' as Etat, texte: () => buildRelanceSms({ etape: i + 1, manquants: ['carte_grise', 'attestation', 'date_sinistre'] }) })),
  { nom: 'Technicien : lien et code', quand: 'Ajouté dans Équipe', etat: 'ok', texte: () => smsTechnicien('lien', { lien: lienT, code: '2600' }) },
  { nom: 'Technicien : nouvelle intervention (si pas de notification)', quand: 'Envoi au technicien', etat: 'ok', texte: () => smsTechnicien('nouvelle', { lien: lienT, resume: { client: 'Léo Roux', ville: 'Saint-Mandé', vitrage: 'pare_brise' } }) },
  { nom: 'Technicien : intervention confirmée (si pas de notification)', quand: 'Date validée', etat: 'ok', texte: () => smsTechnicien('confirmee', { lien: lienT, resume: { client: 'Léo Roux', ville: 'Saint-Mandé', vitrage: 'pare_brise' }, debut: new Date('2026-11-26T08:00:00Z') }) },
  { nom: 'Documents vérifiés', quand: 'Toutes les pièces validées', etat: 'ok', texte: () => smsDocumentsVerifies() },
]
// ?equipe : seulement les mails et SMS des techniciens et calibreurs
const EQUIPE = new URLSearchParams(location.search).has('equipe')
if (EQUIPE) { mails.splice(0, mails.length, ...mails.filter((m) => m.g.startsWith('Technicien') || m.g === 'Calibreur')); sms.splice(0, sms.length, ...sms.filter((x) => x.nom.startsWith('Technicien'))) }
let vu = new URLSearchParams(location.search).get('m') ?? (() => { try { return localStorage.getItem('mail-vu') ?? 'mail3' } catch { return 'mail3' } })()
function rendreMail() {
  const m = mails.find((x) => x.id === vu) ?? mails[0]!
  document.querySelectorAll<HTMLButtonElement>('nav button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === m.id)))
  const r = m.mail()
  document.getElementById('meta')!.innerHTML = `<b>${esc(m.nom)}</b> <span class="pill ${m.etat}">${LBL[m.etat]}</span><div class="muted">Quand : ${esc(m.quand)} · Objet : <span style="color:var(--ink)">${esc(r.subject)}</span></div>`
  ;(document.getElementById('f') as HTMLIFrameElement).srcdoc = r.html
}

document.getElementById('app')!.innerHTML = `<div class="wrap">
  <header><h1>Mails et SMS Express Pare-Brise</h1><p class="muted">Aperçu local, rien n’est envoyé. Les textes viennent du code : toute modification s’affiche ici en direct.</p></header>
  <section><h2>Relances : selon ce que le client a fait sur son lien sécurisé</h2>
    <p class="muted">Coche ce que le client a envoyé : la relance liste exactement ce qui manque. Rythme : ${DELAIS_H.map((h) => `J+${h / 24}`).join(', ')} après l’envoi du lien, entre 8 h et 21 h, mail + SMS.</p>
    <div class="sim"><div class="card ctrl">
      ${PIECES.map(([c, l]) => `<label>${esc(l)}<select data-c="${c}" style="margin-left:auto"><option value="manquant">manquante</option><option value="recu">reçue</option><option value="refaire">à refaire</option></select></label>`).join('')}
      <label><input type="checkbox" id="date"> Date du sinistre renseignée</label>
      <label><input type="checkbox" id="declare"> « Enregistrer ma déclaration » cliqué</label>
      <div><div class="muted" style="font-size:13px;margin-bottom:4px">Relance</div><div class="steps">${DELAIS_H.map((h, i) => `<button type="button" data-e="${i + 1}" aria-pressed="${i === 0}">${i + 1} · J+${h / 24}</button>`).join('')}</div></div>
      <p id="verdict"></p></div>
      <div class="out" id="simOut">
        <div class="card"><b>SMS</b> <span class="muted">(jamais de lien)</span><div class="bubble" id="simSms" style="margin-top:6px"></div></div>
        <div class="card"><span class="muted">Objet du mail client :</span> <b id="simObj"></b></div>
        <div class="two"><div><div class="muted">Mail au client</div><iframe id="simMail" title="Mail de relance"></iframe></div><div><div class="muted">Mail au bureau (pour appeler le client)</div><iframe id="simBureau" title="Mail au bureau"></iframe></div></div>
      </div></div></section>
  <section><h2>Tous les mails</h2><div class="main"><nav class="card" id="nav"></nav><div class="out"><div class="card" id="meta"></div><iframe id="f" title="Aperçu du mail"></iframe></div></div></section>
  <section><h2>Autres SMS</h2><div class="sms">${sms.map((s) => `<div class="card"><b>${esc(s.nom)}</b> <span class="pill ${s.etat}">${LBL[s.etat]}</span><div class="muted" style="font-size:13px">${esc(s.quand)}</div><div class="bubble" style="margin-top:6px">${esc(s.texte())}</div></div>`).join('')}</div></section>
</div>`
if (EQUIPE) { const sec = document.querySelector('.wrap > section'); if (sec) (sec as HTMLElement).hidden = true; document.querySelector('header h1')!.textContent = 'Mails et SMS des techniciens et calibreurs' }
let g = ''
const nav = document.getElementById('nav')!
for (const m of mails) { if (m.g !== g) { g = m.g; nav.insertAdjacentHTML('beforeend', `<div class="g">${g}</div>`) } nav.insertAdjacentHTML('beforeend', `<button type="button" data-id="${m.id}"><span>${esc(m.nom)}</span><small><span class="pill ${m.etat}">${LBL[m.etat]}</span> ${esc(m.quand)}</small></button>`) }
nav.addEventListener('click', (e) => { const b = (e.target as HTMLElement).closest('button'); if (!b) return; vu = b.dataset.id!; try { localStorage.setItem('mail-vu', vu) } catch { /* rien */ } rendreMail() })
document.querySelectorAll<HTMLSelectElement>('select[data-c]').forEach((s) => s.addEventListener('change', () => { sim.etat[s.dataset.c!] = s.value as 'recu'; rendreSim() }))
document.getElementById('date')!.addEventListener('change', (e) => { sim.date = (e.target as HTMLInputElement).checked; rendreSim() })
document.getElementById('declare')!.addEventListener('change', (e) => { sim.declare = (e.target as HTMLInputElement).checked; rendreSim() })
document.querySelectorAll<HTMLButtonElement>('.steps button').forEach((b) => b.addEventListener('click', () => { sim.etape = Number(b.dataset.e); document.querySelectorAll('.steps button').forEach((x) => x.setAttribute('aria-pressed', String(x === b))); rendreSim() }))
if (!EQUIPE) rendreSim()
rendreMail()
