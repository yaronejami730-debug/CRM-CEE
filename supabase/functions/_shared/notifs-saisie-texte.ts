// Notifications de l'app de saisie (/saisie) : logique pure, testée par vitest (src/edge/notifs-saisie.test.ts).
// 09/12/2026 : refonte demandée par le propriétaire. Les téléphones de la saisie ne reçoivent PLUS QUE ces notifications :
//   🟠 Nouveau lead (9 h-21 h)                      · 🔴 N leads reçus cette nuit (9 h)
//   ⚫ Lead toujours pas appelé (15 min, une fois)  · 🟢 Rappel client (15 min avant)
//   ⚪ N clients : documents pas reçus (9 h)        · ⚪ Lien ouvert
//   🔵 Document reçu · 🔵 Photos manquantes (2 h après le dernier envoi) · 🔵 Intervention prévue demain (18 h la veille)
//   💬 Nouveau message (tout message du dossier, sauf ceux écrits par la saisie)
// Le CRM garde ses anciennes notifications (pousserBureau, option crm) : rien ici ne le concerne.
// Toutes les heures sont celles de Paris. Journée de la saisie : 9 h – 21 h ; la nuit, aucune notification immédiate.

export interface NotifSaisie { titre: string; corps: string; icon: string; page: string; tag: string }

export const DEBUT_JOUR_SAISIE = 9, FIN_JOUR_SAISIE = 21
/** Nombre maximum d'identifiants dans une adresse (« ids= ») : l'adresse reste courte */
export const MAX_IDS = 60

// ===== Heures de Paris =====
const parts = (d: Date) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'long', hour12: false }).formatToParts(d)
  const v = (t: string) => p.find((x) => x.type === t)?.value ?? ''
  return { y: Number(v('year')), mo: Number(v('month')), j: Number(v('day')), h: Number(v('hour')) % 24, mi: Number(v('minute')) }
}
/** Date du jour à Paris, « AAAA-MM-JJ » */
export const jourParis = (d: Date) => { const p = parts(d); return `${p.y}-${String(p.mo).padStart(2, '0')}-${String(p.j).padStart(2, '0')}` }
export const heureParis = (d: Date) => parts(d).h
/** L'instant UTC correspondant à « jour à h:m » heure de Paris (heure d'été comprise) */
export function instantParis(jour: string, h: number, m = 0): Date {
  const [y, mo, j] = jour.split('-').map(Number) as [number, number, number]
  const naif = Date.UTC(y, mo - 1, j, h, m)
  const p = parts(new Date(naif))
  const decalage = Date.UTC(p.y, p.mo - 1, p.j, p.h, p.mi) - naif   // +1 h ou +2 h
  return new Date(naif - decalage)
}
/** 9 h – 21 h à Paris */
export const enJournee = (d: Date) => { const h = heureParis(d); return h >= DEBUT_JOUR_SAISIE && h < FIN_JOUR_SAISIE }
/** Le prochain 9 h (Paris) à partir d'une date de nuit (ou la date elle-même en journée) */
export function prochain9h(d: Date): Date {
  if (enJournee(d)) return d
  const jour = heureParis(d) >= FIN_JOUR_SAISIE ? jourParis(new Date(d.getTime() + 12 * 3600_000)) : jourParis(d)
  return instantParis(jour, DEBUT_JOUR_SAISIE)
}
/** La nuit qui se termine ce matin à 9 h : de 21 h la veille à 9 h aujourd'hui */
export function nuitDe(now: Date): { debut: Date; fin: Date } {
  const auj = jourParis(now)
  const veille = jourParis(new Date(instantParis(auj, 12).getTime() - 24 * 3600_000))
  return { debut: instantParis(veille, FIN_JOUR_SAISIE), fin: instantParis(auj, DEBUT_JOUR_SAISIE) }
}

// ===== Textes =====
/** « 9 h », « 14 h 30 » */
export const heureCourte = (h: number, m: number) => `${h} h${m ? ` ${String(m).padStart(2, '0')}` : ''}`
const JOURS = ['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi']
const jourSemaine = (jour: string) => { const [y, mo, j] = jour.split('-').map(Number) as [number, number, number]; return JOURS[new Date(Date.UTC(y, mo - 1, j)).getUTCDay()]! }
const jjmm = (jour: string) => `${jour.slice(8, 10)}/${jour.slice(5, 7)}`
/** « aujourd’hui à 14 h 30 », « demain à 9 h », « jeudi 11/12 à 9 h » */
export function quandFr(quand: Date, now: Date): string {
  const j = jourParis(quand), p = parts(quand)
  const demain = jourParis(new Date(instantParis(jourParis(now), 12).getTime() + 24 * 3600_000))
  const jour = j === jourParis(now) ? 'aujourd’hui' : j === demain ? 'demain' : `${jourSemaine(j)} ${jjmm(j)}`
  return `${jour} à ${heureCourte(p.h, p.mi)}`
}
/** Intervention : « jeudi 11/12 à 9 h » (sans heure : « jeudi 11/12 ») */
export function interventionFr(date: string, heure: string | null | undefined): string {
  const j = date.slice(0, 10), m = /^(\d{1,2}):(\d{2})/.exec(heure ?? '')
  return `${jourSemaine(j)} ${jjmm(j)}${m ? ` à ${heureCourte(Number(m[1]), Number(m[2]))}` : ''}`
}
/** « 15 min », « 1 h 05 », « 12 h » */
export function dureeFr(minutes: number): string {
  const m = Math.max(0, Math.round(minutes))
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60), r = m % 60
  return `${h} h${r ? ` ${String(r).padStart(2, '0')}` : ''}`
}
export const nomClient = (prenom: string | null | undefined, nom: string | null | undefined, repli = 'Client') => [prenom, nom].map((x) => (x ?? '').trim()).filter(Boolean).join(' ') || repli
const court = (t: string, n: number) => { const x = t.replace(/\s+/g, ' ').trim(); return x.length > n ? `${x.slice(0, n - 1)}…` : x }

// ===== Adresses dans l'app (lien profond) =====
// ?v=leads&id=<lead>        → la fenêtre « Créer le dossier » de ce lead
// ?v=leads&ids=a,b&sel=nuit → Leads filtrés sur ces leads (bandeau « N leads reçus cette nuit · Tout afficher »)
// ?v=fiche&id=<dossier>&onglet=messages|pieces → la fiche, partie Messages ou Pièces
// ?v=dossiers&ids=a,b&sel=docs → Dossiers filtrés sur ces dossiers (bandeau « N clients : documents pas reçus · Tout afficher »)
export const pageLead = (id: string) => `?v=leads&id=${id}`
export const pageDossier = (id: string, onglet?: 'messages' | 'pieces' | 'rg') => `?v=fiche&id=${id}${onglet ? `&onglet=${onglet}` : ''}`
export const pageListe = (v: 'leads' | 'dossiers', ids: string[], sel: string) => `?v=${v}&ids=${ids.slice(0, MAX_IDS).join(',')}&sel=${sel}`

// ===== Les notifications =====
export const notifNouveauLead = (leadId: string): NotifSaisie => ({ titre: '🟠 Nouveau lead', corps: '', icon: '/notif/lead.png', page: pageLead(leadId), tag: `lead-${leadId}` })
export const notifLeadsNuit = (ids: string[]): NotifSaisie => ({ titre: `🔴 ${ids.length} lead${ids.length > 1 ? 's' : ''} reçu${ids.length > 1 ? 's' : ''} cette nuit`, corps: '', icon: '/notif/nuit.png', page: pageListe('leads', ids, 'nuit'), tag: 'leads-nuit' })
export const notifPasAppele = (leadId: string, minutes: number): NotifSaisie => ({ titre: '⚫ Lead toujours pas appelé', corps: `Depuis ${dureeFr(minutes)}`, icon: '/notif/pas-appele.png', page: pageLead(leadId), tag: `lead-${leadId}` })
export const notifRappel = (o: { nom: string; quand: Date; now: Date; dossierId?: string | null; leadId?: string | null; cle: string }): NotifSaisie => ({
  titre: '🟢 Rappel client', corps: `${o.nom} · ${quandFr(o.quand, o.now)}`, icon: '/notif/rappel.png',
  page: o.dossierId ? pageDossier(o.dossierId) : pageLead(o.leadId ?? ''), tag: `rappel-${o.cle}` })
export const notifDocsPasRecus = (ids: string[]): NotifSaisie => ({ titre: `⚪ ${ids.length} client${ids.length > 1 ? 's' : ''} : documents pas reçus`, corps: '', icon: '/notif/lien.png', page: pageListe('dossiers', ids, 'docs'), tag: 'docs-pas-recus' })
export const notifLienOuvert = (dossierId: string, nom: string): NotifSaisie => ({ titre: '⚪ Lien ouvert', corps: `${nom} vient d’ouvrir son lien`, icon: '/notif/lien.png', page: pageDossier(dossierId, 'pieces'), tag: `lien-${dossierId}` })
export const notifDocument = (dossierId: string, nom: string, quoi: string[]): NotifSaisie => ({ titre: '🔵 Document reçu', corps: `${nom} · ${quoi.join(', ')}`, icon: '/notif/document.png', page: pageDossier(dossierId, 'pieces'), tag: `doc-${dossierId}` })
/** 12/12/2026 : 📨 dossier prêt pour Réseau Glace (avis d’impôt + attestation, ou complet), pas encore envoyé. Une fois par palier et par dossier. */
export const notifPretRG = (dossierId: string, nom: string, estComplet: boolean): NotifSaisie => ({ titre: estComplet ? '🟢 Dossier complet : rappeler le client pour la pose' : '🟡 Avis d’impôt + taxe foncière reçus',
  corps: `${nom} · ${estComplet ? 'avis d’impôt, taxe foncière et carte d’identité reçus' : 'il manque la carte d’identité'}`, icon: '/notif/document.png', page: pageDossier(dossierId, 'rg'), tag: `rg-${dossierId}` })
export const notifPhotosManquantes = (dossierId: string, nom: string, manquantes: string[]): NotifSaisie => ({ titre: '🔵 Documents manquants', corps: `${nom} · ${manquantes.join(', ')}`, icon: '/notif/document.png', page: pageDossier(dossierId, 'pieces'), tag: `photos-${dossierId}` })
export const notifInterventionDemain = (dossierId: string, nom: string, date: string, heure: string | null): NotifSaisie => ({ titre: '🔧 Pose prévue demain', corps: `${nom} · ${interventionFr(date, heure)}`, icon: '/notif/intervention.png', page: pageDossier(dossierId), tag: `intervention-${dossierId}` })
/** Message : l'auteur est le client → « Sophie Martin : … » ; sinon « Sophie Martin · Mehdi : … » (on sait toujours de quel dossier il s'agit) */
export function notifMessage(o: { dossierId: string; client: string; auteur: string | null; deClient: boolean; texte: string; id?: string | number }): NotifSaisie {
  const qui = o.deClient || !o.auteur?.trim() ? o.client : `${o.client} · ${o.auteur.trim()}`
  return { titre: '💬 Nouveau message', corps: `${qui} : ${court(o.texte, 140)}`, icon: '/notif/message.png', page: `?v=chat&id=${o.dossierId}`, tag: `msg-${o.dossierId}-${o.id ?? Date.now()}` }
}
// TODO (09/12/2026) : 🟣 notification violette « démarche du client auprès de son assureur, pas encore de confirmation de Réseau Glace » :
// sera spécifiée plus tard par le propriétaire (icône /notif/pas-precomplet.png disponible). Ne rien envoyer en attendant.

// ===== Pièces du client (17/12/2026, Eco Habitat / CEE) =====
// Pièces exigées (même liste que le portail : client-portal/lib.ts REQUIRED_SLOTS) : avis d’impôt (cl_carte_grise / carte_grise_client),
// taxe foncière (cl_memo_assurance / attestation_client), carte d’identité (cl_identite / identite_client). Plus de photos du véhicule.
// « Pré-complet » = avis d’impôt + taxe foncière (on peut déjà classer le foyer). « Complet » = les 3 pièces.
export const PHOTOS_CLIENT: { slot: string; nom: string }[] = [{ slot: 'cl_identite', nom: 'carte d’identité' }]
export const SLOTS_EXIGES = ['cl_carte_grise', 'cl_memo_assurance', 'cl_identite']
const DOC_SLOT: Record<string, string> = { carte_grise_client: 'cl_carte_grise', carte_grise: 'cl_carte_grise', attestation_client: 'cl_memo_assurance', attestation: 'cl_memo_assurance', identite_client: 'cl_identite' }
/** Les pièces reçues d'un dossier, à partir des photos du client et des documents */
export function piecesRecues(photos: { step_key: string }[], docs: { kind: string }[]): Set<string> {
  const s = new Set<string>(photos.map((p) => p.step_key))
  for (const d of docs) { const x = DOC_SLOT[d.kind]; if (x) s.add(x) }
  return s
}
export const precomplet = (r: Set<string>) => r.has('cl_carte_grise') && r.has('cl_memo_assurance')
export const complet = (r: Set<string>) => SLOTS_EXIGES.every((s) => r.has(s))
/** Pièces encore attendues (noms lisibles) */
export const photosManquantes = (r: Set<string>) => [['cl_carte_grise', 'avis d’impôt'], ['cl_memo_assurance', 'taxe foncière'], ['cl_identite', 'carte d’identité']].filter(([k]) => !r.has(k)).map(([, n]) => n)

const NOM_PHOTO_EQUIP: Record<string, string> = { cl_bris_1: 'photo des radiateurs', cl_bris_2: 'photo du chauffage', cl_bris_3: 'photo du ballon' }
/** Événement de la file dossier_changements → la pièce reçue du client (null : pas une pièce du client) */
export function pieceDuChangement(c: { quoi: string; avant: string | null; apres: string | null }): string | null {
  if (c.quoi === 'document') return c.apres === 'carte_grise_client' ? 'avis d’impôt' : c.apres === 'attestation_client' ? 'taxe foncière' : c.apres === 'identite_client' ? 'carte d’identité' : null
  if (c.quoi !== 'photo' || c.avant !== 'client') return null
  const l = (c.apres ?? '').toLowerCase()
  if (l.startsWith('avis d’impôt')) return 'avis d’impôt'
  if (l.includes('foncière') || l.startsWith('attestation')) return 'taxe foncière'
  if (l.includes('identité')) return 'carte d’identité'
  for (const [k, n] of Object.entries(NOM_PHOTO_EQUIP)) if (l.includes(k)) return n
  return 'photo de l’équipement'
}

/** Lead jamais appelé ? (« Appeler » ou appui sur le numéro : call_count / last_call_at ; ou état changé) */
export const jamaisAppele = (l: { call_count?: number | null; last_call_at?: string | null; etat?: string | null; ouvert_at?: string | null }) =>
  !(l.call_count ?? 0) && !l.last_call_at && (l.etat ?? 'nouveau') === 'nouveau'

/** « Lead toujours pas appelé » : 15 min après l'arrivée (lead de nuit : 15 min après 9 h), en journée, rattrapage 2 h au plus.
 *  Renvoie les minutes d'attente depuis l'arrivée, ou null si ce n'est pas le moment. */
export function pasAppeleDu(cree: Date, now: Date): number | null {
  if (!enJournee(now)) return null
  const echeance = prochain9h(cree).getTime() + 15 * 60_000
  if (now.getTime() < echeance || now.getTime() - echeance > 2 * 3600_000) return null
  return (now.getTime() - cree.getTime()) / 60_000
}

/** 10/12/2026 (audit) : le texte noté dans la file (dossier_changements.apres, 300 caractères) est-il celui de ce message ?
 *  Un message programmé est noté « ⏰ <texte> » à son envoi (SQL 155) : sans ce cas, il n'était jamais retrouvé et la saisie
 *  recevait « 💬 Nouveau message » pour son propre message programmé. */
export function memeMessage(body: string | null | undefined, apres: string | null | undefined): boolean {
  const a = apres ?? '', b = body ?? ''
  return b.slice(0, 300) === a || (a.startsWith('⏰ ') && `⏰ ${b}`.slice(0, 300) === a)
}
