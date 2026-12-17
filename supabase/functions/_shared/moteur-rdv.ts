// Moteur de rendez-vous (09/12/2026, SQL 148) : faire converger la cliente, le technicien et le calibreur sur le MÊME créneau,
// la pose puis le calibrage (le calibreur arrive à la fin de la pose ; 15/12/2026 : plus un tampon de 15-20 min). Règles du propriétaire :
//  • la saisie note d'abord les souhaits de la cliente ; avec calibrage, le calibreur est consulté en premier, puis le technicien
//    (« ★ Recommandé », sans jamais dire pourquoi) ; technicien et calibreur ne se parlent jamais, chacun son app ;
//  • rien n'est officiel tant que le CRM n'a pas cliqué « Confirmer » ; il ne peut confirmer qu'un créneau où les trois ont dit oui
//    ET où le calibrage suit exactement la pose.
// Pur, sans dépendance : fonction technicien et front (CRM, apps). Testé par vitest.

export interface Creneau {
  id: string
  debut_pose: string            // ISO
  duree_pose_min: number
  debut_calib: string | null    // ISO ; null sans calibrage
  calibrage: boolean
  source: 'client' | 'calibreur' | 'technicien' | 'bureau'
  client_ok: boolean | null
  tech_ok: boolean | null
  calib_ok: boolean | null
  tech_demande_at?: string | null
  calib_demande_at?: string | null
  annule_at?: string | null
  confirme_at?: string | null
}
export type Partie = 'client' | 'tech' | 'calib'

export const DUREE_POSE_DEFAUT = 90
/** 15/12/2026 (appel du calibreur) : un tampon entre la fin de la pose et l'arrivée du calibreur, pour que les deux ne se
 *  chevauchent pas (réglable dans rdv_moteur_reglages.tampon_calib_min, SQL 157). */
export const TAMPON_CALIB_DEFAUT = 20
/** Fin de la pose (= début du calibrage quand il n'y a pas de tampon) */
export const finPose = (debutPose: Date, dureePoseMin: number) => new Date(debutPose.getTime() + dureePoseMin * 60_000)
/** Le calibrage commence à la fin de la pose, plus le tampon */
export const debutCalibrage = (debutPose: Date, dureePoseMin: number, tamponMin = 0) => new Date(debutPose.getTime() + (dureePoseMin + tamponMin) * 60_000)
/** L'heure de pose qui va avec l'heure du calibreur (saisie à la main après sa réponse WhatsApp) */
export const debutPosePourCalib = (debutCalib: Date, dureePoseMin: number, tamponMin = 0) => new Date(debutCalib.getTime() - (dureePoseMin + tamponMin) * 60_000)
/** Écart maximal entre la fin de la pose et l'arrivée du calibreur (au-delà, ce n'est plus « à la suite ») */
export const ECART_CALIB_MAX = 60
/** Le calibrage suit la pose : jamais avant sa fin, au plus 60 min après (15/12/2026 : avant, exactement à la minute de fin, sans tampon possible) */
export const colle = (c: Pick<Creneau, 'debut_pose' | 'duree_pose_min' | 'debut_calib' | 'calibrage'>) => {
  if (!c.calibrage) return true
  if (!c.debut_calib) return false
  const ecart = (Date.parse(c.debut_calib) - finPose(new Date(c.debut_pose), c.duree_pose_min).getTime()) / 60_000
  return ecart >= 0 && ecart <= ECART_CALIB_MAX
}

/** Les parties qui doivent dire oui pour ce créneau */
export const parties = (c: Pick<Creneau, 'calibrage'>): Partie[] => (c.calibrage ? ['client', 'tech', 'calib'] : ['client', 'tech'])
const val = (c: Creneau, p: Partie) => (p === 'client' ? c.client_ok : p === 'tech' ? c.tech_ok : c.calib_ok)

export interface EtatCreneau { accord: boolean; refuse: boolean; oui: number; requis: number; manquent: Partie[]; refusePar: Partie[] }
export function etatCreneau(c: Creneau): EtatCreneau {
  const ps = parties(c)
  const refusePar = ps.filter((p) => val(c, p) === false), manquent = ps.filter((p) => val(c, p) == null)
  const oui = ps.filter((p) => val(c, p) === true).length
  return { accord: oui === ps.length && colle(c), refuse: refusePar.length > 0, oui, requis: ps.length, manquent, refusePar }
}
/** Créneaux ouverts (ni annulés ni confirmés, pas passés), du plus proche de l'accord au plus lointain, puis par date */
export function classer(cs: Creneau[], maintenant = new Date()): Creneau[] {
  return cs.filter((c) => !c.annule_at && !c.confirme_at && Date.parse(c.debut_pose) > maintenant.getTime() && !etatCreneau(c).refuse)
    .sort((a, b) => etatCreneau(b).oui - etatCreneau(a).oui || Date.parse(a.debut_pose) - Date.parse(b.debut_pose))
}

/** À qui poser la question, créneau par créneau (une seule fois chacun) :
 *  avec calibrage, le calibreur d'abord ; le technicien seulement sur les créneaux que le calibreur a acceptés (« ★ Recommandé »)
 *  ou qu'il a lui-même proposés ; le calibreur est interrogé sur les créneaux proposés par le technicien. */
export function questions(cs: Creneau[], maintenant = new Date()): { creneau: string; partie: 'tech' | 'calib' }[] {
  const out: { creneau: string; partie: 'tech' | 'calib' }[] = []
  for (const c of classer(cs, maintenant)) {
    if (c.calibrage) {
      if (c.calib_ok == null && !c.calib_demande_at) out.push({ creneau: c.id, partie: 'calib' })
      if (c.calib_ok === true && c.tech_ok == null && !c.tech_demande_at) out.push({ creneau: c.id, partie: 'tech' })
    } else if (c.tech_ok == null && !c.tech_demande_at) out.push({ creneau: c.id, partie: 'tech' })
  }
  return out
}
/** Ce que voit le technicien : les créneaux sur lesquels on attend sa réponse, « recommandé » = le calibreur a dit oui (jamais affiché comme tel) */
export const pourTechnicien = (cs: Creneau[], maintenant = new Date()) =>
  classer(cs, maintenant).filter((c) => !c.calibrage || c.calib_ok === true || c.source === 'technicien')
    .map((c) => ({ id: c.id, debut_pose: c.debut_pose, duree_pose_min: c.duree_pose_min, recommande: c.calibrage ? c.calib_ok === true : c.client_ok === true, reponse: c.tech_ok }))
/** Ce que voit le calibreur : l'heure de SON calibrage (jamais celle de la pose ni qui l'a proposée) */
export const pourCalibreur = (cs: Creneau[], maintenant = new Date()) =>
  classer(cs, maintenant).filter((c) => c.calibrage && c.debut_calib)
    .map((c) => ({ id: c.id, debut_calib: c.debut_calib!, reponse: c.calib_ok, repondu_at: (c as { calib_rep_at?: string | null }).calib_rep_at ?? null, repondu_par: (c as { calib_rep_par?: string | null }).calib_rep_par ?? null }))

/** Souhait de la cliente → heure de début de pose : « matin » 9 h, « après-midi » 14 h, sinon l'heure donnée (HH:MM) */
export function heureSouhait(moment: string): string | null {
  if (moment === 'matin') return '09:00'
  if (moment === 'apres_midi') return '14:00'
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(moment) ? moment : null
}
/** Libellé « mardi 9 h 00 → 10 h 30, calibrage à 10 h 30 » (heure de Paris) */
export function libelle(c: Pick<Creneau, 'debut_pose' | 'duree_pose_min' | 'calibrage' | 'debut_calib'>): string {
  const f = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o }).format(d)
  const h = (d: Date) => f(d, { hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', ' h ')
  const d0 = new Date(c.debut_pose), fin = finPose(d0, c.duree_pose_min)
  return `${f(d0, { weekday: 'long', day: 'numeric', month: 'long' })} · pose ${h(d0)} → ${h(fin)}${c.calibrage ? ` · calibrage ${h(c.debut_calib ? new Date(c.debut_calib) : fin)}` : ''}`
}

// ---- 10/12/2026 : le rendez-vous confirmé, écrit dans le dossier et affiché EN HAUT du dossier CRM (demande du propriétaire :
// « rien n'est marqué en haut », et une pose du lendemain n'apparaissait pas « pour demain »). Tout est en heure de Paris :
// date_intervention est une date AAAA-MM-JJ (jamais la date UTC, qui recule d'un jour entre minuit et 1 h / 2 h du matin).

/** Jour et heure de Paris d'un instant : { jour: 'AAAA-MM-JJ', heure: 'HH:MM' } (heure 00 à 23, jamais « 24:00 ») */
export function paris(x: Date): { jour: string; heure: string } {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(x).map((o) => [o.type, o.value])) as Record<string, string>
  return { jour: `${p.year}-${p.month}-${p.day}`, heure: `${p.hour === '24' ? '00' : p.hour}:${p.minute}` }
}
/** Ce que « Confirmer » écrit dans le dossier : début et fin de la pose */
export function champsRdvConfirme(c: Pick<Creneau, 'debut_pose' | 'duree_pose_min'>) {
  const d = paris(new Date(c.debut_pose)), f = paris(finPose(new Date(c.debut_pose), c.duree_pose_min))
  return { date_intervention: d.jour, heure_intervention: `${d.heure}:00`, heure_fin_intervention: `${f.heure}:00`, tech_rdv_notifie: `${d.jour} ${d.heure}` }
}

const hFr = (hhmm: string) => `${Number(hhmm.slice(0, 2))} h ${hhmm.slice(3, 5)}`
/** « mardi 15 décembre » depuis une date AAAA-MM-JJ (sans fuseau : le jour écrit est le jour affiché) */
export function jourFr(jour: string): string {
  const [y, m, d] = jour.slice(0, 10).split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(Date.UTC(y!, m! - 1, d!, 12)))
}

export type EnTeteRdv =
  | { type: 'rdv'; pose: string; calib: string | null; par: string | null; passe: boolean; quand: 'aujourd’hui' | 'demain' | null }
  | { type: 'recherche' }
  | null
/** Le bandeau du haut du dossier :
 *  📅 « Rendez-vous pose : mardi 15 décembre, 10 h 00 → 11 h 30 » · 📐 « Calibrage : 11 h 30 (Speed Adas) » · « Confirmé par la saisie / le bureau »,
 *  ou ⏳ « Rendez-vous en cours de recherche » (moteur lancé, rien de confirmé). `conf` = le créneau confirmé du moteur (rdv_creneaux),
 *  pris en compte seulement s'il correspond encore à la date du dossier (sinon la date a été fixée autrement, ex. « Fixer la date »). */
export function enTeteRdv(
  d: { date_intervention?: string | null; heure_intervention?: string | null; heure_fin_intervention?: string | null; rdv_moteur_at?: string | null; pose_suspendue_at?: string | null },
  conf?: (Pick<Creneau, 'debut_pose' | 'duree_pose_min' | 'debut_calib' | 'calibrage'> & { confirme_par?: string | null }) | null,
  calib?: { prevu_at?: string | null; nom?: string | null; requis?: boolean } | null,
  maintenant = new Date(),
): EnTeteRdv {
  if (!d.date_intervention) return d.rdv_moteur_at && !d.pose_suspendue_at ? { type: 'recherche' } : null
  const jour = d.date_intervention.slice(0, 10), debut = d.heure_intervention ? d.heure_intervention.slice(0, 5) : null
  const pc = conf ? paris(new Date(conf.debut_pose)) : null
  const c = conf && pc && pc.jour === jour && (!debut || pc.heure === debut) ? conf : null
  const fin = d.heure_fin_intervention ? d.heure_fin_intervention.slice(0, 5) : c ? paris(finPose(new Date(c.debut_pose), c.duree_pose_min)).heure : null
  const pose = `${jourFr(jour)}${debut ? `, ${hFr(debut)}${fin && fin > debut ? ` → ${hFr(fin)}` : ''}` : ''}`
  // calibrage : l'heure du créneau confirmé, sinon celle de la mission du calibreur, sinon la fin de la pose.
  // 10/12/2026 : mission du calibreur fixée un AUTRE jour que la pose (le bureau choisit le jour du calibreur à part) → on affiche ce jour
  // et cette heure (« mercredi 16 décembre, 9 h 00 »), jamais la fin de la pose ; la fin de la pose ne sert qu'en l'absence de date du calibreur.
  const prevu = calib?.prevu_at ? paris(new Date(calib.prevu_at)) : null
  const memeJour = !!prevu && prevu.jour === jour
  const autreJour = !!prevu && !memeJour && !(c?.calibrage && c.debut_calib)
  const hCal = c?.calibrage && c.debut_calib ? paris(new Date(c.debut_calib)).heure : prevu ? prevu.heure : (c?.calibrage || calib?.requis) && fin ? fin : null
  const avecCalib = !!(c?.calibrage || calib?.requis || prevu)
  const calibTxt = avecCalib ? `${autreJour ? `${jourFr(prevu!.jour)}, ` : ''}${hCal ? hFr(hCal) : 'heure à fixer'}${calib?.nom ? ` (${calib.nom})` : ''}` : null
  const par = c?.confirme_par ? (c.confirme_par === 'Saisie' ? 'Confirmé par la saisie' : 'Confirmé par le bureau') : null
  const auj = paris(maintenant).jour, demain = paris(new Date(Date.parse(`${auj}T12:00:00Z`) + 86_400_000)).jour
  return { type: 'rdv', pose, calib: calibTxt, par, passe: jour < auj, quand: jour === auj ? 'aujourd’hui' : jour === demain ? 'demain' : null }
}

// ---- 10/12/2026 (audit) : changement de personne et relances du moteur.
// Les réponses d'un créneau (rdv_creneaux) ne disent pas QUI a répondu : quand le technicien (ou le calibreur) du dossier change,
// ou qu'il est retiré, ses « Oui » ne doivent plus compter pour le suivant (sinon le bureau confirmait une date que le nouveau
// n'avait jamais acceptée) et le nouveau doit être interrogé tout de suite (pas 3 h plus tard à la relance).

/** Réponses du technicien effacées sur les créneaux encore ouverts du dossier (changement ou retrait du technicien) */
export const RAZ_TECH = { tech_ok: null, tech_rep_at: null, tech_demande_at: null, relance_at: null, accord_notifie_at: null } as const
/** Réponses du calibreur effacées (changement ou retrait du calibreur) ; le jeton des boutons de l'e-mail aussi : l'ancien lien ne marche plus */
export const RAZ_CALIB = { calib_ok: null, calib_rep_at: null, calib_rep_par: null, calib_demande_at: null, calib_jeton: null, relance_at: null, accord_notifie_at: null } as const

/** Relance (« une seule relance » par créneau) : les créneaux DUS = une question sans réponse posée avant `limite` et pas encore relancée
 *  (`forcer` : le bureau clique « Relancer », relance_at est ignoré). Seuls ces créneaux sont redemandés ; tous reçoivent relance_at,
 *  même si la question n'a pas pu repartir (plus de technicien, plus de calibreur, créneau refusé entre-temps) : sinon la tâche de chaque
 *  minute les reprenait sans fin et renvoyait des rappels en boucle. */
export function relancesDues<T extends Creneau & { relance_at?: string | null }>(cs: T[], limite: Date, forcer = false): { dus: string[]; creneaux: T[] } {
  const t = limite.getTime()
  const du = (ok: boolean | null, demande: string | null | undefined) => ok == null && !!demande && Date.parse(demande) <= t
  const dus: string[] = []
  const creneaux = cs.map((c) => {
    if (c.annule_at || c.confirme_at || (!forcer && c.relance_at)) return c
    const dt = du(c.tech_ok, c.tech_demande_at), dc = c.calibrage && du(c.calib_ok, c.calib_demande_at)
    if (!dt && !dc) return c
    dus.push(c.id)
    return { ...c, ...(dt ? { tech_demande_at: null } : {}), ...(dc ? { calib_demande_at: null } : {}) }
  })
  return { dus, creneaux }
}
