import { telFr } from '../lib/telFr'
import { ongletDeLUrl, selectionDeLUrl, texteSelection, type Selection } from './lienProfond'
import { ChoixVueRG, useVueRG } from '../ui/VueRG'
import { aidePlanLarge, courtPlanLarge, titreGrosPlan, zoneDossier, type Zone } from '../../supabase/functions/_shared/photos-vitrage'
import { e164 } from '../../supabase/functions/ringover/lib.ts'
import EtapeChip, { LegendeEtapes } from '../ui/EtapeChip'
import CommuneInput from '../rdv/CommuneInput'
import RappelRapide, { type RappelLigne } from '../rappel/RappelRapide'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import Agenda, { type AgendaSource, type RappelAgenda } from '../agenda/Agenda'
import StatsCompletes, { type StatsData } from '../stats/StatsCompletes'
import LeadsStats, { type LeadsStatsData } from '../stats/LeadsStats'
import JourParJour, { type JourData } from '../stats/JourParJour'
import { ETAT, ETATS, aCompter, aTraiter as etatATraiter, niveauNrp } from './etatsLead'
import { appelerRingover } from '../lib/ringover'
import { reponseDeclaration } from '../lib/sinistre'
import Circonstances from '../dossiers/Circonstances'
import CalibrageQuestion from '../dossiers/CalibrageQuestion'
import { enregistrer, zipReseauGlace } from './zipRG'
import { canalEcrit, clientSaisie } from '../lib/ecrit'
import { ecouterBdg, surMajBdg } from '../lib/bdgDirect'
import MoteurRdv, { adresseComplete, type ApiRdv, type InfosRdv } from '../dossiers/MoteurRdv'
import RappelLead, { PastilleRappel } from './RappelLead'
import RdvPrincipe, { type DossierPrincipe } from './RdvPrincipe'
import RdvNouveau, { type DossierRdv, type LeadRdv } from './RdvNouveau'
import { ArrowLeft, ArrowRight, Ban, Calendar, MessageCircle, Check, FolderOpen, LayoutDashboard, Megaphone, Phone, PhoneMissed, Plus, RotateCcw, Search, Send, Users, Wrench } from '../ui/icons'
import Recrutement from './Recrutement'
import AdresseInput, { type AdresseChoisie } from '../rdv/AdresseInput'
import Plate from '../ui/Plate'
import ElementsPicker from './ElementsPicker'
import { DocViewerHost, openViewer } from '../lib/docViewer'
import { CODE_PAUSE_MS, accesParCode, cleSession, codeComplet, envoiApresPause, longueurCode, memoriserJeton, memoriserLongueur } from './acces'
import { versionLisible } from '../lib/version'
import { ACCEPT_PIECE, preparerPiece } from '../lib/pieceFichier'
import { correspond, type LigneRecherche } from './recherche'
import { ETAPES_BUREAU, etapeValide, nomEtape } from '../../supabase/functions/_shared/etapes'
import { abonnerPush, CONSIGNE_IPHONE, ecouterMessages, installee, iPhone, preparerWebApp, pushPossible } from './webApp'
import InstallerApp from './InstallerApp'
import QualifCee from './QualifCee'
import { QUALIF_VIDE, zoneDe, type Qualif } from '../../supabase/functions/_shared/cee'
import CadeauChoix from '../ui/CadeauChoix'
import { OuiNon } from '../ui/Choix'
import ApercuPiece, { IconeAttestation, IconeCarteGrise, IconePhotos } from './ApercuPiece'
import { CIRCONSTANCES_MIN } from '../../supabase/functions/saisie-dossier/lib'
import { LIEU_AIDE, LIEU_ERREUR, lieuOk, verifierCirconstances } from '../../supabase/functions/_shared/circonstances-regle'
import { fenetre as fenetreLead, heureFr as heureLead } from '../../supabase/functions/_shared/horaires-leads'
import Lecteur from '../ui/Lecteur'
import { ChoixPour, EtatProgramme, etiquettePour, Programmer, type Pour, type Present, type Programme } from '../dossiers/Destinataire'
import { etatMessage, pourValide } from '../../supabase/functions/_shared/messages-programmes'
import DateChamp from '../ui/DateChamp'
import { useBarreClavier } from '../lib/barreClavier'
import PriseRdvBouton from '../dossiers/PriseRdvBouton'
import { VERIF_BDG, VerifBdgBandeau } from '../dossiers/VerifBdg'

// Formulaire public de saisie d'un dossier (/saisie/:jeton), 23/11/2026. Pas de CRM, pas de compte : la personne remplit, envoie,
// le dossier est créé et le client reçoit tout de suite le lien de son portail par SMS et par e-mail (fonction saisie-dossier).
const FN_URL = (import.meta.env.VITE_SAISIE_URL as string | undefined) ?? (import.meta.env.DEV ? '/__saisie' : `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/saisie-dossier`)
// Code d'accès demandé avant d'entrer, puis à nouveau au bout de 2 heures (session signée par le serveur, gardée sur ce téléphone)
// 16/12/2026 (SQL 167) : une session par lien (un même téléphone peut ouvrir le lien principal et un lien nominatif sans qu'ils s'écrasent)
const CLE_SESSION = cleSession(location.pathname.split('/')[2] ?? '')
const lireSession = (): string => { try { const v = JSON.parse(localStorage.getItem(CLE_SESSION) ?? 'null') as { session: string; exp: number } | null; return v && v.exp > Date.now() ? v.session : '' } catch { return '' } }
const ecrireSession = (v: { session: string; exp: number } | null) => { try { if (v) localStorage.setItem(CLE_SESSION, JSON.stringify(v)); else localStorage.removeItem(CLE_SESSION) } catch { /* navigation privée */ } }
// 26/11/2026 : barre à gauche Dashboard · Dossiers · Leads. « Dossiers » (la liste avec ses filtres) est la page de départ.
type Vue = 'dashboard' | 'dossiers' | 'agenda' | 'messages' | 'chat' | 'leads' | 'recrutement' | 'nouveau' | 'fiche'
const vueDeLUrl = (): { vue: Vue; id: string } => { const q = new URLSearchParams(location.search); const v = q.get('v'); return { vue: v === 'nouveau' || v === 'fiche' || v === 'chat' || v === 'messages' || v === 'dashboard' || v === 'leads' || v === 'recrutement' || v === 'agenda' ? v : 'dossiers', id: q.get('id') ?? '' } }
const estBase = (v: Vue) => v === 'dossiers' || v === 'messages' || v === 'dashboard' || v === 'leads' || v === 'recrutement' || v === 'agenda'
const adresse = (v: Vue, i = '') => (v === 'dossiers' ? location.pathname : `?v=${v}${i ? `&id=${i}` : ''}`)
const dateFr = (d: string | null | undefined) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '')
interface Ligne extends LigneRecherche { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; statut: string; created_at: string; etape_bureau?: string | null
  rg_dossier?: string | null; date_intervention?: string | null; heure_intervention?: string | null
  /** 15/12/2026 (SQL 158) */ alerte_plaque?: string | null; cession_signee?: boolean | null; /** SQL 162 */ verif_bdg?: 'ok' | 'assure_attente' | 'attente' | 'refuse' | null }
type PieceFiche = { ref: string; quoi: 'carte_grise' | 'attestation' | 'photo'; mime: string; slot?: string; recu?: string; prise?: string | null; mode?: string | null }
type DemandeFiche = { slot: string; le: string; message: string | null; recu: string | null }
interface Fiche {
  dossier: Ligne & { client_email: string | null; client_adresse: string | null; rdv_adresse?: string | null; rdv_commune?: string | null; elements_endommages: string[] | null; contexte_sinistre: string | null; date_sinistre: string | null; date_declaration: string | null; lieu_sinistre?: string | null
    date_intervention: string | null; heure_intervention: string | null; plaque: string | null; marque: string | null; modele: string | null; assureur: string | null
    franchise?: number | string | null; vin?: string | null; annee?: number | null; n_contrat?: string | null; n_sinistre?: string | null; rg_dossier?: string | null; calibrage_reponse?: string | null; tech_contact_id?: string | null
    pose_suspendue_at?: string | null; pose_suspendue_raison?: string | null; pose_suspendue_note?: string | null; tech_facturation_at?: string | null; nrp?: number | null
    cadeau_id?: string | null; cadeau_annonce_at?: string | null; acquis_at?: string | null; merci_a_envoyer?: boolean | null; merci_envoye_at?: string | null
    /** 15/12/2026 (SQL 158) */ cession_signee?: boolean | null; cession_signee_at?: string | null; cadeau_type?: string | null; cadeau_remis_at?: string | null; cadeau_remis_par?: string | null }
  technicien?: { nom: string; telephone: string | null } | null
  lien: string; envoye: string | null; canal: string | null; ouvert: string | null; /** 16/12/2026 */ lien_suivi?: { premier: string | null; etape: string | null; etape_at: string | null }; pieces: PieceFiche[]; demandes?: DemandeFiche[]; etape?: string; rappels?: RappelLigne[]
}
interface Msg { /** 16/12/2026 : bureau prévenu */ recu?: boolean; id: number; moi: boolean; qui: string; texte: string; le: string; appel?: boolean; audio?: string | null; vocal?: boolean; pour?: string | null
  /** 10/12/2026 (SQL 155) : message programmé */ envoyer_at?: string | null; envoye_at?: string | null; annule_at?: string | null; annule_par?: string | null }
// Rapidité (23/11/2026) : ce qui a déjà été lu reste en mémoire le temps de la page (jamais sur le disque) : l'écran s'affiche tout de suite,
// puis se met à jour en arrière-plan.
const memo = new Map<string, unknown>()
const garde = <T,>(k: string): T | null => (memo.get(k) as T | undefined) ?? null
const heureFr = (d: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(new Date(d))
const jour = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d)
const telOk = (t: string) => /^0[1-9]\d{8}$/.test(t.replace(/\D/g, '').replace(/^0033/, '0').replace(/^33(?=\d{9}$)/, '0'))
const mailOk = (e: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e.trim())
const VIDE = { qualif: QUALIF_VIDE as Qualif, prenom: '', nom: '', telephone: '', email: '', plaque: '', adresse: '', lat: null as number | null, lon: null as number | null, insee: null as string | null, commune: null as string | null, elements: [] as string[], date_sinistre: '', date_declaration: '', lieu: '', lieu_insee: null as string | null, circonstances: '' }
const hier = () => jour(new Date(Date.now() - 86400_000))

// Aperçu LOCAL seulement (?apercu dans l'adresse, jamais en production) : fausses alertes pour voir le rendu sans code ni serveur.
const APERCU = import.meta.env.DEV && (new URLSearchParams(location.search).has('apercu') || location.pathname.startsWith('/saisie/apercu'))   // 09/12/2026 : /saisie/apercu suffit
const FAUX: Alerte[] = [
  { dossier_id: 'a1', type: 'piece', texte: 'Avis d’impôt reçue.', le: new Date(Date.now() - 2 * 60_000).toISOString(), n: 1, client: 'Julie Dupont' },
  { dossier_id: 'a2', type: 'message', texte: 'Message de Omar : « Je serai là à 10 h, le client peut-il laisser la voiture dehors ? »', le: new Date(Date.now() - 9 * 60_000).toISOString(), n: 2, client: 'Brian Barret-Lallemend' },
  { dossier_id: 'a3', type: 'technicien', texte: 'Omar propose : jeu. 27/11 9 h, ven. 28/11 14 h. À valider avec le client.', le: new Date(Date.now() - 40 * 60_000).toISOString(), n: 1, client: 'Mickael Bod' },
  { dossier_id: 'a4', type: 'appel', texte: 'Appel sortant · 3 min', le: new Date(Date.now() - 3 * 3600_000).toISOString(), n: 1, client: 'Amelle Boukrine' },
  { dossier_id: 'a5', type: 'etape', texte: 'Étape : Attente documents → Documents reçus · à vérifier', le: new Date(Date.now() - 5 * 3600_000).toISOString(), n: 3, client: 'Sarah Maghraoui' },
]
let fauxN = 0
function fauxAppel(body: Record<string, unknown>): unknown {
  // aperçu seulement : simuler une coupure réseau (localStorage « apercu-panne »)
  if (body.action === 'create' && localStorage.getItem('apercu-panne')) throw Object.assign(new Error('Connexion impossible.'), { status: 0 })
  if (body.action === 'alertes') {
    fauxN++
    if (fauxN % 3 === 0) FAUX.unshift({ dossier_id: `n${fauxN}`, type: ['piece', 'message', 'declaration'][fauxN % 3]!, texte: ['Taxe foncière reçue.', 'Message du client : « Merci, à demain »', 'Le client a terminé sa déclaration.'][fauxN % 3]!, le: new Date().toISOString(), n: 1, client: ['Lydia Larek', 'Karim Tranzal', 'Hachim Ahmed'][fauxN % 3]! })
    return { alertes: [...FAUX] }
  }
  if (body.action === 'stats') {
    const jours = Array.from({ length: 14 }, (_, i) => new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10))
    return { stats: { crees_30j: 47, rg_heures_accord: 31, interventions_auj: 1, interventions_7j: 4, leads_auj: 3, leads_30j: 18, leads_a_traiter: 2, leads_transformes_30j: 10, leads_heures_dossier: 2.5,
      par_etape: { nouveau: 2, attente_documents: 33, attente_verif_rg: 2, chez_rg: 4, complement: 1, acceptation: 1, intervention: 2, intervention_planifiee: 2, intervention_en_cours: 1 }, crees_auj: 4, crees_jours: jours.map((j, i) => ({ j, n: [4, 6, 3, 5, 2, 0, 1, 7, 4, 3, 5, 6, 2, 4][i] })), complets: 9, incomplets: 33, complets_auj: 1, heures_moyenne: 26.5, heures_mediane: 14,
      rg_auj: 2, rg_en_cours: 3, rg_jours: jours.map((j, i) => ({ j, n: [2, 1, 0, 3, 0, 0, 0, 1, 2, 0, 1, 0, 0, 1][i], dossiers: i === 0 ? [{ id: 'a1', numero: 'D-26-0057', client: 'Julie Dupont', etape: 'attente_verif_rg', le: new Date().toISOString() }, { id: 'a2', numero: 'D-26-0055', client: 'Brian Barret-Lallemend', etape: 'acceptation', le: new Date().toISOString() }] : [] })) } }
  }
  if (body.action === 'resume') return { resume: 'Avis d’impôt et attestation reçues. Omar intervient vendredi 27 à 10 h ; Réseau Glace a fini la vérification BDG.', points: ['📄 Avis d’impôt reçue le 24 nov.', '💬 Réseau Glace (Vérification BDG) : client contacté, déclaration faite le 24 nov.', '🔧 Technicien prévenu le 25 nov.', '📅 Rendez-vous vendredi 27 novembre à 10 h', '⏳ En attente de l’intervention'] }
  if (body.action === 'config') return { canal: '', vapid: '', email: '' }
  if (body.action === 'leads_jour') { const jours = Array.from({ length: 14 }, (_, i) => { const leads = (i * 7) % 6 + 1, meta = Math.ceil(leads / 2); return { j: new Date(Date.now() - i * 86_400_000).toISOString().slice(0, 10), leads, meta, google: leads - meta, autres: 0, appeles: leads - 1, nrp: 1, perdus: 0, dossiers: Math.floor(leads / 2), rg: Math.floor(leads / 3), accord: Math.floor(leads / 4), poses: i > 4 ? Math.floor(leads / 5) : 0 } })
    const som = (k: string) => jours.reduce((a, x) => a + (x as unknown as Record<string, number>)[k]!, 0)
    return { stats: { jours, total: { leads: som('leads'), meta: som('meta'), google: som('google'), appeles: som('appeles'), dossiers: som('dossiers'), rg: som('rg'), accord: som('accord'), poses: som('poses') } } } }
  if (body.action === 'leads_stats') return { stats: { jours: 30, total: 46, dossiers: 15, argent: false, maj: null, campagnes: null,
    kpi: { auj: 4, hier: 10, j7: 29, j7_avant: 21, a_traiter: 24, jamais_appeles: 9, appel_min: 12, appel_5min: 14, appeles: 37, dossier_h: 13.6 },
    par_etat: { nouveau: 9, nrp1: 6, nrp2: 3, nrp3: 1, rappeler: 3, reflechit: 2, pas_interesse: 4, faux_numero: 2, deja_fait: 1, dossier: 15 },
    heures: Array.from({ length: 60 }, (_, i) => ({ d: (i % 7) + 1, h: 8 + ((i * 5) % 15), n: 1 + (i % 4) })),
    dommages: [{ nom: 'Fissure', n: 18 }, { nom: 'Impact', n: 14 }, { nom: 'Pare-Brise', n: 10 }, { nom: 'Lunette Arrière', n: 4 }],
    marques: [{ nom: 'Peugeot', n: 9 }, { nom: 'Renault', n: 8 }, { nom: 'Volkswagen', n: 5 }, { nom: 'Bmw', n: 4 }],
    departements: [{ dep: '91', n: 8 }, { dep: '94', n: 6 }, { dep: '93', n: 5 }, { dep: '95', n: 4 }],
    par_plateforme: [{ pf: 'meta', recus: 31, pct: 67, appeles: 27, dossiers: 11, perdus: 6 }, { pf: 'google', recus: 11, pct: 24, appeles: 10, dossiers: 3, perdus: 2 }, { pf: 'site', recus: 4, pct: 9, appeles: 4, dossiers: 1, perdus: 0 }, { pf: 'autre', recus: 0, pct: null, appeles: 0, dossiers: 0, perdus: 0 }].map((p) => ({ ...p, depense: null, clics: null, impressions: null })),
    par_jour: Array.from({ length: 30 }, (_, i) => ({ j: new Date(Date.now() - (29 - i) * 86_400_000).toISOString().slice(0, 10), meta: (i * 7) % 3, google: i % 3 === 0 ? 1 : 0, autres: i % 9 === 0 ? 1 : 0, dep_meta: null, dep_google: null })) } }
  if (body.action === 'cession') return { signee: null, depose: false }   // 15/12/2026 : aperçu
  if (body.action === 'stats_completes') return { stats: { jours: 30, entonnoir: [['cree', 'Dossiers créés', 47], ['lien', 'Lien envoyé au client', 43, 0.1], ['ouvert', 'Lien ouvert par le client', 17], ['cg', 'Avis d’impôt reçue', 11, 17], ['att', 'Attestation reçue', 10, 19], ['complet', 'Dossier complet', 10, 19], ['rg', 'Chez Réseau Glace', 6, 30], ['accord', 'Accord de l’assurance', 4, 52], ['planif', 'Intervention planifiée', 4, 20], ['fait', 'Intervention faite', 1, 140]].map(([cle, nom, n, h]) => ({ cle, nom, n, h })),
    liens: { envoyes: 43, par_sms_email: 31, email_seul: 11, sms_seul: 1, ouverts: 17, jamais_ouverts: 26, h_ouverture: 3 }, relances: { total: 78, avec_sms: 46, bureau: 9, dossiers_relances: 35, par_numero: [32, 19, 11, 9, 7].map((e, i) => ({ n: i + 1, envoyees: e, reponses: [1, 1, 1, 0, 0][i]! })), complets_sans_relance: 6, complets_apres_relance: 3, jamais_complets_relances: 30 },
    leads: { recus: 9, ouverts: 9, transformes: 1, perdus: 0, h_dossier: 0.1, par_source: [{ source: 'Meta Ads', recus: 6, transformes: 1 }] }, appels: { dossiers: 12, leads: 0, nrp_dossiers: 2 }, reseauglace: { messages: 59, demandes: 3, h_accord: 40 },
    notifications: { etape: 96, message: 45, relance: 41 }, par_jour: Array.from({ length: 30 }, (_, i) => ({ j: new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10), crees: (i * 7) % 5, liens: (i * 3) % 4, complets: i % 3 === 0 ? 1 : 0, leads: i % 4 })),
    par_etape: { attente_documents: 33, attente_verif_rg: 6, intervention: 2 }, bloques: 2 } }
  if (body.action === 'agenda') { const j = (n: number) => { const d = new Date(String(body.du)); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) }
    return { noms: { c1: 'Omar' }, profils: [], lignes: [{ id: 'f4', numero: 'D-26-0046', statut: 'Planifié', technicien_id: null, tech_contact_id: 'c1', client_prenom: 'Lucas', client_nom: 'Martin', date_intervention: j(1), heure_intervention: '10:00:00', rdv_commune: 'Créteil', rdv_adresse: null, client_adresse: '94000 Créteil', plaque: null, marque: null, modele: null, sent_to_tech_at: null },
      { id: 'f1', numero: 'D-26-0059', statut: 'Planifié', technicien_id: null, tech_contact_id: 'c1', client_prenom: 'Adrien', client_nom: 'Feliz Boto', date_intervention: j(3), heure_intervention: '14:30:00', rdv_commune: 'Meaux', rdv_adresse: null, client_adresse: '77100 Meaux', plaque: null, marque: null, modele: null, sent_to_tech_at: null },
      { id: 'f4', numero: 'D-26-0046', statut: 'Planifié', technicien_id: null, tech_contact_id: null, client_prenom: 'Lucas', client_nom: 'Martin', date_intervention: j(2), heure_intervention: '16:00:00', heure_fin_intervention: '17:00:00', calibrage: 'Speed Adas', rdv_commune: 'Créteil', rdv_adresse: null, client_adresse: '94000 Créteil', plaque: 'GH-482-KL', marque: null, modele: null, sent_to_tech_at: 'x' }],
      rappels: [{ id: 'l-r0', type: 'lead', quand: new Date(Date.now() - 26 * 3600_000).toISOString(), nom: 'Karim B.', telephone: '0611223344', detail: 'Clio 4 · Pare-brise fissuré', lead_id: 'r0' },
        { id: 'l-r1', type: 'lead', quand: new Date(Date.now() + 2 * 3600_000).toISOString(), nom: 'Sofiane Haddad', telephone: '0612345678', detail: 'Peugeot 308 · Pare-brise fissuré', lead_id: 'l1' },
        { id: 'd-r2', type: 'dossier', quand: new Date(Date.now() + 22 * 3600_000).toISOString(), nom: 'Adrien Feliz Boto', telephone: '0613945896', detail: 'D-26-0059 · programmé par Noam', dossier_id: 'f1' },
        { id: 'p-f5', type: 'principe', quand: (() => { const d = new Date(String(body.du)); d.setDate(d.getDate() + 2); d.setHours(11, 0, 0, 0); return d.toISOString() })(), nom: 'Inès Roche', telephone: '0644332211', detail: 'D-26-0050 · Clio 5', dossier_id: 'f5' }] } }
  if (body.action === 'leads') return { leads: [
    { id: 'l1', contact_prenom: 'Sofiane', contact_nom: 'Haddad', telephone: '+33 6 12 34 56 78', email: null, plaque: 'GH-482-KL', ville: 'Créteil', code_postal: '94000', source: 'Meta Ads', campagne: 'Pare-brise IDF novembre', annonce: null, formulaire: null, plateforme: 'ig', vehicule: 'Peugeot 308', dommage: 'Pare-brise fissuré', notes: null, statut: 'Nouveau', call_count: 0, last_call_at: null, demande_at: null, created_at: new Date(Date.now() - 12 * 60_000).toISOString() },
    { id: 'l2', contact_prenom: null, contact_nom: null, telephone: null, email: 'm.durand@exemple.fr', plaque: 'FT-120-AB', ville: null, code_postal: null, source: 'Google Ads', campagne: 'Recherche « pare-brise assurance »', annonce: null, formulaire: null, plateforme: null, vehicule: null, dommage: null, notes: null, statut: 'Injoignable', etat: 'rappeler', next_callback_at: new Date(Date.now() - 4 * 60_000).toISOString(), commentaire: 'Rappeler après sa réunion, a déjà un devis ailleurs', call_count: 1, last_call_at: new Date(Date.now() - 3 * 3600_000).toISOString(), demande_at: null, created_at: new Date(Date.now() - 5 * 3600_000).toISOString() },
    { id: 'l3', contact_prenom: 'Inès', contact_nom: 'Roche', telephone: '0644332211', email: 'ines@exemple.fr', plaque: null, ville: 'Meaux', code_postal: '77100', source: 'Meta Ads', campagne: null, annonce: null, formulaire: null, plateforme: null, vehicule: 'Clio 5', dommage: 'Impact', notes: null, statut: 'Contacté', etat: 'dossier', dossier_id: 'f5', dossier_etape: 'attente_documents', dossier_numero: 'D-26-0050', call_count: 2, last_call_at: null, demande_at: null, created_at: new Date(Date.now() - 2 * 86400_000).toISOString() },
    { id: 'l4', contact_prenom: 'Jeremy', contact_nom: 'Martin', telephone: '0699887766', email: null, plaque: 'EK-555-PL', ville: 'Paris', code_postal: '75011', source: 'Google Ads', campagne: null, annonce: null, formulaire: null, plateforme: null, vehicule: 'BMW X1', dommage: 'Pare-brise fissuré', notes: null, statut: 'Contacté', etat: 'dossier', dossier_id: 'f3', dossier_etape: 'chez_rg', dossier_numero: 'D-26-0062', call_count: 3, last_call_at: null, demande_at: null, created_at: new Date(Date.now() - 86400_000).toISOString() },
  ] }
  if (body.action === 'pieces_etat') return { etats: [{ id: 'f1', pieces: 'precomplet', ouvert: true }, { id: 'f2', pieces: 'rien', ouvert: false }, { id: 'f3', pieces: 'partiel', ouvert: true }, { id: 'f4', pieces: 'complet', ouvert: true }, { id: 'f5', pieces: 'rien', ouvert: true }] }
  if (body.action === 'liste') return { dossiers: [
    { id: 'f1', numero: 'D-26-0059', client_prenom: 'Adrien', client_nom: 'Feliz Boto', client_telephone: '0613945896', statut: 'Nouveau', created_at: new Date().toISOString(), etape_bureau: 'attente_verif_rg', rg_dossier: '232333' },
    { id: 'f2', numero: 'D-26-0036', client_prenom: 'Nadia', client_nom: 'Belkacem', client_telephone: '0711223344', statut: 'Nouveau', created_at: new Date(Date.now() - 3 * 86400_000).toISOString(), etape_bureau: 'attente_verif_rg', rg_dossier: null },
    { id: 'f3', numero: 'D-26-0062', client_prenom: 'Jeremy', client_nom: 'Martin', client_telephone: '0699887766', statut: 'Nouveau', created_at: new Date(Date.now() - 86400_000).toISOString(), etape_bureau: 'acceptation', plaque: 'EK-555-PL' },
    { id: 'f4', numero: 'D-26-0046', client_prenom: 'Lucas', client_nom: 'Martin', client_telephone: '0655443322', statut: 'Planifié', created_at: new Date(Date.now() - 6 * 86400_000).toISOString(), etape_bureau: 'intervention_planifiee', date_intervention: new Date(Date.now() + 86400_000).toISOString().slice(0, 10), heure_intervention: '10:00:00' },
    { id: 'f5', numero: 'D-26-0050', client_prenom: 'Inès', client_nom: 'Roche', client_telephone: '0644332211', statut: 'Nouveau', created_at: new Date(Date.now() - 2 * 86400_000).toISOString(), etape_bureau: 'attente_documents' },
  ] }
  if (body.action === 'fiche') return { dossier: { id: 'f1', numero: 'D-26-0059', client_prenom: 'Adrien', client_nom: 'Feliz Boto', client_telephone: '0613945896', statut: 'Nouveau', created_at: new Date().toISOString(), client_email: 'adrienfelizboto@gmail.com', client_adresse: '8 rue Capdebat, 64800 Pardies-Piétat', elements_endommages: null, contexte_sinistre: null, date_sinistre: null, date_declaration: null, date_intervention: null, heure_intervention: null, plaque: 'CG-351-XF', marque: 'Toyota', modele: 'Corolla', assureur: 'Direct Assurance' }, lien: 'https://crm-eco-cee.vercel.app/c/abcdefghijklmnopqrstuvwxyz0123456789', envoye: null, canal: null, ouvert: null, pieces: [{ ref: 'doc:00000000-0000-0000-0000-000000000001', quoi: 'carte_grise', mime: 'application/pdf' }, { ref: 'doc:00000000-0000-0000-0000-000000000002', quoi: 'attestation', mime: 'application/pdf' }], etape: 'pieces_recues', rappels: [] }
  if (body.action === 'conversations') return { conversations: [
    { id: 'f1', nom: 'Adrien Feliz Boto', plaque: 'GH-123-AB', numero: 'D-26-0059', dernier: { texte: "Nouveau message sur le dossier, j'ai contacté le client", qui: '🤖 Réseau Glace', moi: false, le: new Date(Date.now() - 600_000).toISOString() }, recus: [new Date(Date.now() - 600_000).toISOString(), new Date(Date.now() - 900_000).toISOString()] },
    { id: 'f4', nom: 'Lucas Martin', plaque: 'FR-456-CD', numero: 'D-26-0046', dernier: { texte: 'Je serai là à 14 h', qui: 'Moi', moi: true, le: new Date(Date.now() - 86400_000).toISOString() }, recus: [] },
  ] }
  if (body.action === 'messages') return { presents: [], messages: [{ id: 1, moi: false, qui: '🤖 Réseau Glace', texte: "Nouveau message sur le dossier\nJ'ai contacté le client afin d'effectuer la déclaration. Celui-ci souhaite passer directement par vos services.\n\nAction réalisée par IBRAHIM L.", le: new Date().toISOString() }] }
  return { ok: true }
}

// 27/11/2026 : réseau du téléphone instable → chaque appel a un délai maximum (25 s) et les LECTURES sont retentées
// automatiquement (2 fois, après 1 s puis 3 s) si le réseau coupe ou si le serveur répond 502/503/504.
// Les écritures (créer, envoyer, changer d'étape…) ne sont jamais rejouées : pas de doublon.
const LECTURES = new Set(['info', 'config', 'liste', 'conversations', 'leads', 'leads_stats', 'leads_jour', 'agenda', 'stats', 'stats_completes', 'alertes', 'fiche', 'messages'])
async function envoyer(body: Record<string, unknown>): Promise<Response> {
  const ctl = new AbortController(), t = window.setTimeout(() => ctl.abort(), 25_000)
  try { return await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal }) }
  finally { window.clearTimeout(t) }
}
async function appel<T>(body: Record<string, unknown>): Promise<T> {
  if (APERCU) return fauxAppel(body) as T
  const relire = LECTURES.has(String(body.action))
  let r: Response | null = null
  for (const pause of relire ? [0, 1000, 3000] : [0]) {
    if (pause) await new Promise((ok) => window.setTimeout(ok, pause))
    try { r = await envoyer(body) } catch { r = null; continue }
    if (!relire || ![502, 503, 504].includes(r.status)) break
  }
  if (!r) throw Object.assign(new Error('Connexion impossible. Vérifiez votre réseau puis réessayez.'), { status: 0 })
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (r.status === 401 && body.action !== 'login') { ecrireSession(null); window.dispatchEvent(new Event('saisie-session')) }
  if (!r.ok) throw Object.assign(new Error(j.error ?? 'Une erreur est survenue. Réessayez.'), { status: r.status })
  return j
}

// 15/12/2026 : document déposé par la saisie (cession de créance signée, facture du cadeau) : POST binaire, jeton et session en en-têtes
export async function deposerDocSaisie(token: string, session: string, id: string, quoi: 'cession' | 'cadeau', f: File) {
  if (f.size > 8 * 1024 * 1024) throw new Error('Fichier trop volumineux (8 Mo maximum).')
  const r = await fetch(`${FN_URL}?doc=${quoi}&id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': f.type || 'application/octet-stream', 'x-saisie-jeton': token, 'x-saisie-session': session }, body: f, cache: 'no-store', referrerPolicy: 'no-referrer' })
  const j = (await r.json().catch(() => ({}))) as { error?: string }
  if (!r.ok) throw new Error(j.error ?? 'Envoi impossible. Réessayez.')
}

// 10/12/2026 : moteur de rendez-vous dans la saisie (même bloc que le CRM, « Confirmer » compris : c'est la saisie qui s'en occupe)
function RdvSaisie({ token, session, id, dossier }: { token: string; session: string; id: string; dossier: { id: string; calibrage_reponse?: string | null; date_intervention?: string | null; rdv_moteur_at?: string | null } }) {
  const [extra, setExtra] = useState<{ rdv_moteur_at?: string | null; date_intervention?: string | null } | null>(null)
  const api = useMemo<ApiRdv>(() => ({
    lire: async () => {
      const r = await appel<Awaited<ReturnType<ApiRdv['lire']>> & { dossier: (NonNullable<InfosRdv['vehicule']> & { rdv_moteur_at?: string | null; date_intervention?: string | null }) | null }>({ action: 'rdv', op: 'voir', token, session, id })
      setExtra(r.dossier)
      return { creneaux: r.creneaux, duree: r.duree, tampon: r.tampon, whatsapp: r.whatsapp, calibreur: r.calibreur, vehicule: r.dossier }
    },
    agir: ({ action, dossier: _d, ...reste }) => appel<Record<string, unknown>>({ ...reste, action: 'rdv', op: String(action).replace(/^crm_rdv_/, ''), token, session, id }),
    // 15/12/2026 (propriétaire) : la saisie propose, le CRM rend le rendez-vous officiel (« Confirmer » et « Fixer » seulement au CRM)
    confirmer: false,
    cession: {
      lire: async () => appel<{ signee: boolean | null; depose: boolean }>({ action: 'cession', token, session, id }),
      repondre: async (_d, v) => { await appel({ action: 'cession', token, session, id, valeur: v }) },
      deposer: async (_d, f) => { await deposerDocSaisie(token, session, id, 'cession', f) },
      demander: async (_d, client) => { await appel({ action: 'ecrire', token, session, id, texte: `✍️ Faire signer la cession de créance à ${client} (pas encore signée : le recontacter pour la signature).`, pour: 'equipe' }) },
    },
    souhaits: async (_d, l) => { await appel({ action: 'souhaits', token, session, id, souhaits: l }) },
    adresse: async (_d, x) => { await appel({ action: 'adresse_rdv', token, session, id, adresse: x.adresse, lat: x.lat, lon: x.lon, insee: x.insee, commune: x.commune }) },
    calibrageParBureau: true,
  }), [token, session, id])
  return <MoteurRdv api={api} dossier={{ ...dossier, ...(extra ?? {}) }} onChange={() => undefined} />
}

// ===== Création de dossier sans perte ni doublon (28/11/2026) =====
// Pendant un appel, l'iPhone coupe souvent les données (réseau sans « 4G voix »/VoLTE) : avant, « Créer le dossier » ne partait pas.
// Maintenant le formulaire est gardé sur le téléphone avec une clé unique et renvoyé tout seul (toutes les 3 à 15 s, au retour du réseau,
// au retour dans l'app, et même après avoir fermé l'app) jusqu'à ce que le serveur réponde. Même clé = même dossier, jamais deux.
interface Attente { cle: string; site: string; saisie: Record<string, unknown>; depuisLead: boolean; le: number }
const CLE_ATTENTE = 'saisie-envoi-attente'
function nouvelleCle(): string {
  try { return crypto.randomUUID() } catch { /* vieux navigateur */ }
  const h = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`
}
const lireAttente = (): Attente | null => { try { const a = JSON.parse(localStorage.getItem(CLE_ATTENTE) ?? 'null') as Attente | null; return a && Date.now() - a.le < 7 * 86_400_000 ? a : null } catch { return null } }
const ecrireAttente = (a: Attente | null) => { try { if (a) localStorage.setItem(CLE_ATTENTE, JSON.stringify(a)); else localStorage.removeItem(CLE_ATTENTE) } catch { /* navigation privée */ } }
const attendreReseau = (ms: number) => new Promise<void>((ok) => {
  const fin = () => { window.clearTimeout(t); window.removeEventListener('online', fin); document.removeEventListener('visibilitychange', vis); ok() }
  const vis = () => { if (!document.hidden) fin() }
  const t = window.setTimeout(fin, ms); window.addEventListener('online', fin); document.addEventListener('visibilitychange', vis)
})
async function creerSansDoublon(token: string, session: string, a: Attente, info: (m: string) => void): Promise<{ numero: string; envoi: string } | { erreur: string; garder?: boolean }> {
  for (let essai = 0; ; essai++) {
    try {
      const r = await appel<{ numero: string; envoi: string }>({ action: 'create', token, session, site: a.site, cle: a.cle, saisie: a.saisie })
      return r
    } catch (e) {
      const st = (e as { status?: number }).status ?? 0
      if (st === 401) return { erreur: 'Code expiré : entrez le code, le dossier partira tout seul ensuite.', garder: true }
      if (st !== 0 && st < 500 && st !== 429) return { erreur: (e as Error).message }   // erreur de saisie : à corriger
      info(st === 0 ? '⏳ Pas de réseau pour l’instant (appel en cours ?). Le dossier partira tout seul dès que le réseau revient : vous pouvez rester en ligne avec le client.' : '⏳ Le serveur ne répond pas encore. Nouvel essai automatique…')
      await attendreReseau(Math.min(15_000, 3000 + essai * 2000))
    }
  }
}

// statistiques des leads par plateforme, sans argent (SQL 121) : jeton et session lus au moment de l'appel
let leadsStatsAcces = { token: '', session: '' }
// appel Ringover en deux temps (serveur de la saisie)
const lancerAppel = (numero: string) => appel<{ ok: boolean }>({ action: 'appeler', ...leadsStatsAcces, numero }).catch((e: Error & { status?: number }) => ({ ok: false, error: e.message, droit: e.status === 403 }))
const chargerJours = (jours: number) => appel<{ stats: JourData }>({ action: 'leads_jour', ...leadsStatsAcces, jours }).then((r) => r.stats)
const chargerLeadsStats = (jours: number) => appel<{ stats: LeadsStatsData }>({ action: 'leads_stats', ...leadsStatsAcces, jours }).then((r) => r.stats)

// défini hors du composant : sinon il serait recréé à chaque frappe et les champs perdraient le focus
interface Nav { actif: Vue; aller: (v: Vue) => void; nouveau: () => void; nLeads: number; nMsg?: number; /** 15/12/2026 : dossiers à traiter (à envoyer à Réseau Glace + acceptés à appeler) */ nDos?: number; /** 09/12/2026 : dans l'agenda, le bouton rouge note un rendez-vous de principe */ principe?: () => void }
// 28/11/2026 : vraies icônes (plus d'emojis), barre claire
const MENU: [Vue, React.ReactNode, string][] = [['dashboard', <LayoutDashboard key="d" />, 'Tableau de bord'], ['dossiers', <FolderOpen key="f" />, 'Dossiers'], ['agenda', <Calendar key="a" />, 'Agenda'], ['messages', <MessageCircle key="m" />, 'Messages'], ['leads', <Megaphone key="l" />, 'Leads'], ['recrutement', <Users key="r" />, 'Recrutement']]
// 16/12/2026 (SQL 167) : lien nominatif : mêmes droits, menu réduit (vues). null = tout le menu.
let VUES_LIEN: Vue[] | null = null
const CLE_PROFIL = 'saisie-profil'
// 16/12/2026 : un profil PAR lien (clé suffixée par le début du jeton). Avec une seule clé, un téléphone qui avait ouvert le lien principal
// puis un lien nominatif (ou l'inverse) ne retrouvait pas le menu du lien : le menu complet s'affichait à la place du menu réduit.
const cleProfil = (tok: string) => `${CLE_PROFIL}:${tok.slice(0, 12)}`
const lireProfil = (tok: string): { nom: string | null; vues: Vue[] | null } | null => {
  try {
    const v = JSON.parse(localStorage.getItem(cleProfil(tok)) ?? localStorage.getItem(CLE_PROFIL) ?? 'null') as { tok: string; nom: string | null; vues: Vue[] | null } | null
    return v && v.tok === tok ? v : null
  } catch { return null }
}
const ecrireProfil = (tok: string, nom: string | null, vues: Vue[] | null) => { try { localStorage.setItem(cleProfil(tok), JSON.stringify({ tok, nom, vues })) } catch { /* navigation privée */ } }
const vuePermise = (v: Vue) => !VUES_LIEN || !estBase(v) || VUES_LIEN.includes(v)

function Shell({ children, large, cloche, nav }: { children: React.ReactNode; large?: boolean; cloche?: React.ReactNode; nav?: Nav }) {
  useBarreClavier()
  const haut = (
    <div className="saisie-haut">
      <button type="button" className="logo-btn" onClick={() => window.dispatchEvent(new Event('saisie-accueil'))} aria-label="Retour aux dossiers"><img src="/logo-couleur.png" alt="Eco Habitat" className="logo" /></button>
      {nav ? <div className="sx-actions">
        <button type="button" className="sx-btn" aria-label="Rechercher un dossier" onClick={() => { nav.aller('dossiers'); window.setTimeout(() => window.dispatchEvent(new Event('saisie-chercher')), 60) }}><Search aria-hidden="true" /><span className="sx-btn-txt">Rechercher</span></button>
        {nav.principe
          ? <button type="button" className="sx-btn rouge" aria-label="Nouveau rendez-vous" onClick={nav.principe}><Plus aria-hidden="true" /><span className="sx-btn-txt">Nouveau rendez-vous</span></button>
          : <button type="button" className="sx-btn rouge" aria-label="Nouveau dossier" onClick={nav.nouveau}><Plus aria-hidden="true" /><span className="sx-btn-txt">Nouveau dossier</span></button>}
        {cloche}
      </div> : cloche}
    </div>
  )
  const page = <div className={`portal apporteur${large ? ' saisie-large' : ''}${nav ? ' sx-main' : ''}`}>{haut}{children}<DocViewerHost /></div>
  if (!nav) return page
  return (
    <div className="sx">
      <nav className="sx-rail" aria-label="Menu">
        {MENU.filter(([v]) => vuePermise(v)).map(([v, ic, nom]) => {
          const on = nav.actif === v || (v === 'dossiers' && nav.actif === 'fiche') || (v === 'messages' && nav.actif === 'chat')
          return <button key={v} type="button" className={`sx-item${on ? ' actif' : ''}`} aria-current={on ? 'page' : undefined} onClick={() => nav.aller(v)}>
            <span className="sx-ic" aria-hidden="true">{ic}</span><span className="sx-nom">{nom}</span>{v === 'dossiers' && (nav.nDos ?? 0) > 0 && <b className="sx-n" title="À traiter">{(nav.nDos ?? 0) > 99 ? '99+' : nav.nDos}</b>}{v === 'leads' && nav.nLeads > 0 && <b className="sx-n">{nav.nLeads > 99 ? '99+' : nav.nLeads}</b>}{v === 'messages' && (nav.nMsg ?? 0) > 0 && <b className="sx-n wa-n">{(nav.nMsg ?? 0) > 99 ? '99+' : nav.nMsg}</b>}</button>
        })}
      </nav>
      {page}
    </div>
  )
}

export default function SaisiePage() {
  const token = location.pathname.split('/')[2] ?? ''
  const [pret0, setPret0] = useState(() => APERCU || !!lireSession())   // code déjà entré : on affiche tout de suite, le lien est vérifié en arrière-plan
  const [fatal, setFatal] = useState('')   // 11/12/2026 : seulement « lien plus valable » (404) ; une coupure réseau ou une 429 ne bloque plus l'app
  const [reseau, setReseau] = useState('')   // 11/12/2026 : vérification du lien impossible pour l'instant (réseau, serveur, 429)
  const [session, setSession] = useState(() => (APERCU ? 'apercu' : lireSession()))
  const [{ vue: vueUrl, id }, setNav] = useState(vueDeLUrl)
  if (VUES_LIEN === null) VUES_LIEN = lireProfil(token)?.vues ?? null
  // 16/12/2026 : VUES_LIEN est une variable du module (lue par le menu) : sans ce compteur, la réponse du serveur ne redessinait rien quand
  // l'app était déjà affichée (session encore valable) → le menu complet restait à l'écran sur un lien nominatif, jusqu'à 30 s
  const [, setProfilV] = useState(0)
  const vue: Vue = vuePermise(vueUrl) ? vueUrl : 'dossiers'
  useEffect(() => (session && !APERCU ? ecouterBdg(clientSaisie) : undefined), [session])   // 16/12/2026 : Vérif BDG en direct (src/lib/bdgDirect.ts)
  const cible = useRef<Vue | null>(null)   // onglet à afficher une fois revenu au début de l'historique
  // 26/11/2026 : historique court. Accueil → Recherche → Fiche au plus ; ouvrir une fiche depuis une fiche (cloche…) REMPLACE la page :
  // « Retour » ramène tout de suite à la liste, jamais 5 retours. Le logo ramène à l'accueil en un appui.
  const profondeur = () => Number((history.state as { n?: number } | null)?.n ?? 0)
  // Les 3 onglets de la barre (Dashboard, Dossiers, Leads) sont au début de l'historique : passer de l'un à l'autre ne l'allonge pas.
  const aller = (v: Vue, i = '') => {
    window.scrollTo({ top: 0 })
    if (estBase(v)) {
      const n = profondeur()
      if (n > 0) { cible.current = v; history.go(-n); return }
      history.replaceState({ n: 0 }, '', adresse(v)); setNav({ vue: v, id: '' }); return
    }
    if (vue === v || !estBase(vue)) history.replaceState({ n: profondeur() }, '', adresse(v, i))
    else history.pushState({ n: profondeur() + 1 }, '', adresse(v, i))
    setNav({ vue: v, id: i })
  }
  const allerRef = useRef(aller); allerRef.current = aller
  const [f, setF] = useState(VIDE)
  // « Sinistre déjà déclaré à l'assurance ? » : oui → date demandée ; non → date du jour (on déclare le jour même)
  const [decl, setDecl] = useState<'' | 'oui' | 'non'>('')
  const [site, setSite] = useState('')   // leurre anti-robot, jamais affiché
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [fait, setFait] = useState<{ numero: string; envoi: string } | null>(null)
  const [lead, setLead] = useState<Lead | null>(null)   // dossier créé depuis un lead de pub
  const [comLead, setComLead] = useState('')   // 07/12/2026 : commentaire du lead, écrit dans la fenêtre « Créer le dossier »
  const [rappelModal, setRappelModal] = useState(false)   // 07/12/2026 : « Programmer un rappel » depuis la fenêtre
  const cle = useRef(nouvelleCle())   // clé du formulaire : une par dossier, renouvelée à chaque nouveau formulaire
  const envoiEnCours = useRef(false)
  const expedierRef = useRef<(a: Attente) => Promise<void>>(async () => undefined)
  const [attente, setAttente] = useState('')   // « envoi en attente du réseau »
  const vueRef = useRef(vue); vueRef.current = vue
  // formulaire commencé ou envoi en attente : la mise à jour automatique de l'app attend (main.tsx)
  useEffect(() => { (window as unknown as { __saisieOccupe?: boolean }).__saisieOccupe = busy || !!attente || JSON.stringify(f) !== JSON.stringify(VIDE) || !!lireAttente() })
  const [annonce, setAnnonce] = useState('')   // « Dossier créé » après un lead (28/11/2026)
  // un envoi resté en attente (réseau coupé, app fermée) repart tout seul dès que le code est entré
  useEffect(() => {
    if (!session || APERCU) return
    const a = lireAttente()
    if (!a || envoiEnCours.current) return
    cle.current = a.cle
    setF((p) => ({ ...p, ...(a.saisie as Partial<typeof p>) }))
    void expedierRef.current(a)
  }, [session])
  useEffect(() => { if (!annonce) return; const t = window.setTimeout(() => setAnnonce(''), 20_000); return () => window.clearTimeout(t) }, [annonce])
  leadsStatsAcces = { token, session }   // jeton + session pour les appels hors composant (stats, appel Ringover)
  const tousLeads = useLeads(token, session)
  const nLeads = tousLeads.filter((l) => !l.dossier_id && aCompter(l.etat ?? (l.statut === 'Perdu' ? 'pas_interesse' : 'nouveau'))).length

  useEffect(() => {
    const m = document.createElement('meta'); m.name = 'robots'; m.content = 'noindex, nofollow'; document.head.appendChild(m)
    const defaireWebApp = preparerWebApp()
    memoriserJeton(token)
    document.title = 'Dossiers · Eco Habitat'
    // 27/11/2026 : sans réseau au démarrage, on réessaie toutes les 5 s au lieu de rester bloqué sur l'erreur
    // 11/12/2026 : une coupure réseau, un serveur lent ou une 429 n'affichent plus « Lien indisponible » à la place de toute l'app :
    // avec un code encore valable l'app reste utilisable (pret0 est déjà vrai) ; sans code, l'écran d'attente montre le message.
    // Les nouvelles tentatives s'espacent (5 s, 10 s, 20 s… jusqu'à 60 s ; 60 s directement après une 429) pour ne pas user le plafond.
    let essai = 0, fini = false, minuteur = 0
    const demarrer = () => appel<{ ok: boolean; n?: number; nom?: string | null; vues?: Vue[] | null }>({ action: 'info', token }).then((r) => { fini = true; VUES_LIEN = r.vues ?? null; ecrireProfil(token, r.nom ?? null, VUES_LIEN); setProfilV((n) => n + 1); setFatal(''); setReseau(''); memoriserLongueur(r.n); setNCode(longueurCode()); setPret0(true) })
      .catch((e: Error & { status?: number }) => {
        if (fini) return
        if (e.status === 404) { fini = true; setFatal('Ce lien n’est plus valable. Demandez un nouveau lien à Eco Habitat.'); return }
        if (++essai >= 2) setReseau(`${e.message} Nouvelle tentative automatique…`)
        minuteur = window.setTimeout(demarrer, e.status === 429 ? 60_000 : Math.min(60_000, 5000 * 2 ** Math.min(essai - 1, 4)))
      })
    void demarrer()
    const retour = () => {
      const c = cible.current; cible.current = null
      if (c && profondeur() === 0) { history.replaceState({ n: 0 }, '', adresse(c)); setNav({ vue: c, id: '' }) } else setNav(vueDeLUrl())
    }
    const expire = () => setSession('')
    window.addEventListener('popstate', retour); window.addEventListener('saisie-session', expire)
    const versAccueil = () => allerRef.current('dossiers'); window.addEventListener('saisie-accueil', versAccueil)
    // au bout de 2 heures, le code est redemandé même si la page reste ouverte
    const t = window.setInterval(() => { if (!APERCU) setSession(lireSession()) }, 60_000)
    return () => { fini = true; window.clearTimeout(minuteur); m.remove(); defaireWebApp(); window.removeEventListener('popstate', retour); window.removeEventListener('saisie-session', expire); window.removeEventListener('saisie-accueil', versAccueil); window.clearInterval(t) }
  }, [token])

  // Web app : canal temps réel et clé des notifications, une fois le code entré
  const [config, setConfig] = useState<{ canal: string; vapid: string; email: string } | null>(null)
  useEffect(() => { if (session) appel<{ canal: string; vapid: string; email: string }>({ action: 'config', token, session }).then(setConfig).catch(() => undefined) }, [token, session])
  // la liste des dossiers est lue d'avance : la recherche s'ouvre sans attente
  // 15/12/2026 : compteur « Dossiers » de la barre (à traiter), relu toutes les 2 min
  const [nDos, setNDos] = useState(0)
  useEffect(() => {
    if (!session) return
    const lireL = () => appel<{ dossiers: Ligne[] }>({ action: 'liste', token, session }).then((r) => { memo.set('liste', r.dossiers); setNDos(r.dossiers.filter((d) => rgAEnvoyer(d) || aAppeler(d)).length) }).catch(() => undefined)
    void lireL(); const t = window.setInterval(() => { if (!document.hidden) void lireL() }, 120_000)
    return () => window.clearInterval(t)
  }, [token, session])
  useEffect(() => {
    if (!config?.canal) return
    const prevenir = (dossierId: string) => window.dispatchEvent(new CustomEvent('saisie-message', { detail: dossierId }))
    const stop = ecouterMessages(config.canal, prevenir)
    const auRetour = () => { if (!document.hidden) prevenir('*') }   // iPhone : WebSocket coupé en arrière-plan, on relit au retour
    document.addEventListener('visibilitychange', auRetour)
    return () => { stop(); document.removeEventListener('visibilitychange', auRetour) }
  }, [config?.canal])

  const set = (k: Exclude<keyof typeof VIDE, 'elements' | 'qualif'>, v: string) => setF((p) => ({ ...p, [k]: v }))
  // Bouton toujours actif (25/11/2026) : nom, prénom, téléphone, e-mail, date du sinistre, déclaration, lieu et circonstances (01/12/2026) bloquent.
  // Au clic, ce qui manque s'entoure de rouge et l'écran remonte au premier champ manquant.
  const manque = {
    nom: !f.nom.trim(), prenom: !f.prenom.trim(), telephone: !telOk(f.telephone), email: !mailOk(f.email),
    // CEE (17/12/2026) : la commune du logement donne la zone du barème ; les questions de qualification ne bloquent pas
    lieu: !lieuOk(f.lieu, f.lieu_insee),
  }
  const [tente, setTente] = useState(false)
  const rouge = (k: keyof typeof manque) => (tente && manque[k] ? ' manque' : '')

  async function envoyer() {
    if (busy) return
    const premier = (Object.keys(manque) as (keyof typeof manque)[]).find((k) => manque[k])
    if (premier) {
      setTente(true); setErr('Complétez les champs entourés de rouge.')
      requestAnimationFrame(() => document.querySelector(`[data-champ="${premier}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }))
      return
    }
    // 07/12/2026 : le commentaire du lead est enregistré avant : le serveur le reprend dans la messagerie du dossier
    if (lead && comLead.trim() !== (lead.commentaire ?? '').trim()) {
      setBusy(true)
      try { await majLead(token, session, lead.id, { commentaire: comLead.trim() || null }, { quoi: 'commentaire', texte: comLead.trim() }) }
      catch (e) { setBusy(false); setErr(`Commentaire non enregistré : ${(e as Error).message}`); return }
      setBusy(false)
    }
    // 28/11/2026 : l'envoi est gardé sur le téléphone (clé unique) et renvoyé tout seul tant que le réseau manque — appel en cours,
    // 4G qui coupe, app fermée puis rouverte. Le serveur ne crée jamais deux dossiers pour la même clé.
    const att: Attente = { cle: cle.current, site, saisie: { ...f, lead_id: lead?.id ?? null }, depuisLead: !!lead && vue === 'leads', le: Date.now() }
    ecrireAttente(att)
    await expedier(att)
  }
  expedierRef.current = (a: Attente) => expedier(a)
  async function expedier(att: Attente) {
    if (envoiEnCours.current) return
    envoiEnCours.current = true; setBusy(true); setErr(''); setAttente('')
    const r = await creerSansDoublon(token, session, att, (m) => setAttente(m))
    envoiEnCours.current = false; setBusy(false); setAttente('')
    if ('erreur' in r) { if (r.garder) setAttente(r.erreur); else { ecrireAttente(null); setErr(r.erreur) } return }
    ecrireAttente(null)
    memo.delete('liste')
    const leadId = att.saisie.lead_id as string | null
    if (leadId) { leadsCache = leadsCache.filter((x) => x.id !== leadId); window.dispatchEvent(new Event('saisie-leads')) }
    const qui = [att.saisie.prenom, att.saisie.nom].filter(Boolean).join(' ')
    if (att.depuisLead || vueRef.current !== 'nouveau') {
      setAnnonce(`✅ Dossier ${r.numero ? `${r.numero} ` : ''}créé pour ${qui}. ${r.envoi === 'non envoyé' ? 'Le lien n’a pas pu partir : renvoyez-le depuis la fiche.' : r.envoi === 'email' ? 'Lien envoyé par e-mail.' : r.envoi === 'sms' ? 'Lien envoyé par SMS.' : 'Lien envoyé par SMS et e-mail.'}`)
      vider(); allerRef.current('dossiers')
    } else { setFait({ numero: r.numero, envoi: r.envoi }); window.scrollTo({ top: 0 }) }
  }

  // 09/12/2026 (SQL 143) : rendez-vous de principe, depuis l'agenda.
  // 11/12/2026 : déclarés ICI, avant les retours anticipés plus bas : sinon le nombre de hooks change entre l'écran du code et l'app
  // (« Cette partie n'a pas pu s'afficher » juste après la saisie du code ou à l'expiration de la session).
  const [principe, setPrincipe] = useState<DossierPrincipe[] | null | false>(false)
  // 12/12/2026 : « Nouveau rendez-vous » (rappel / principe / pose) depuis l'agenda
  const [rdvN, setRdvN] = useState<{ quand?: Date; dossiers: DossierRdv[] | null; leads: LeadRdv[] | null } | false>(false)
  const [agendaV, setAgendaV] = useState(0)
  const [nCode, setNCode] = useState(longueurCode)   // 11/12/2026 : longueur du code d'accès (donnée par le serveur), 0 = inconnue

  // 09/12/2026 : notification d'un lead (?v=leads&id=…) → sa fenêtre « Créer le dossier » s'ouvre dès que la liste est lue (son dossier s'il en a un)
  const leadUrl = useRef(vue === 'leads' ? id : '')
  const ouvrirLeadRef = useRef<(l: Lead) => void>(() => undefined)
  useEffect(() => {
    const lid = leadUrl.current
    if (!lid || !session) return
    const x = tousLeads.find((y) => y.id === lid)
    if (!x) return
    leadUrl.current = ''
    if (x.dossier_id) { allerRef.current('fiche', x.dossier_id); return }
    history.replaceState(history.state, '', '?v=leads'); ouvrirLeadRef.current(x)
  }, [tousLeads, session])

  const nMsg = useNonLus(token, session)   // 16/12/2026 : remonté AVANT les retours anticipés (il plantait l'app au passage code → app : erreur #310)
  // 11/12/2026 : AUCUN hook après ces retours anticipés (sinon React plante : erreurs #310 / #300 au passage code ⇄ app)
  if (fatal) return <Shell><div className="card"><h1>Lien indisponible</h1><p className="muted">{fatal}</p></div></Shell>
  if (!pret0) return <Shell><div className="card"><p className="muted">Chargement…</p>{reseau && <p className="muted small" role="status">{reseau}</p>}</div></Shell>
  if (!session) return <Shell><CodeAcces token={token} longueur={nCode} onOk={(v) => { ecrireSession(v); setSession(v.session) }} /></Shell>

  const cloche = <Cloche token={token} session={session} onOuvrir={(i) => aller('fiche', i)} />
  const vider = () => { if (envoiEnCours.current) return; cle.current = nouvelleCle(); setF(VIDE); setDecl(''); setTente(false); setFait(null); setErr(''); setLead(null); setComLead(''); setRappelModal(false) }
  const nav: Nav = { actif: vue, aller: (v) => aller(v), nLeads, nMsg, nDos, nouveau: () => { if (fait || lead || vue !== 'nouveau') vider(); aller('nouveau') } }
  // 09/12/2026 (SQL 143) : rendez-vous de principe, depuis l'agenda (ses deux états sont déclarés plus haut, avant les retours anticipés)
  const ouvrirPrincipe = () => {
    setPrincipe((memo.get('liste') as DossierPrincipe[] | undefined) ?? null)
    void appel<{ dossiers: DossierPrincipe[] }>({ action: 'liste', token, session }).then((r) => { memo.set('liste', r.dossiers); setPrincipe((p) => (p === false ? p : r.dossiers)) }).catch(() => undefined)
  }
  const ouvrir = (i: string) => aller('fiche', i)
  const ouvrirRdv = (quand?: Date) => {
    setRdvN({ quand, dossiers: (memo.get('liste') as DossierRdv[] | undefined) ?? null, leads: leadsCache.length ? leadsCache : null })
    void appel<{ dossiers: DossierRdv[] }>({ action: 'liste', token, session }).then((r) => { memo.set('liste', r.dossiers); setRdvN((x) => (x === false ? x : { ...x, dossiers: r.dossiers })) }).catch(() => undefined)
    void appel<{ leads: Lead[] }>({ action: 'leads', token, session }).then((r) => { leadsCache = r.leads; setRdvN((x) => (x === false ? x : { ...x, leads: r.leads })) }).catch(() => setRdvN((x) => (x === false ? x : { ...x, leads: x.leads ?? [] })))
  }
  // un lead s'ouvre dans la fenêtre « Créer le dossier » (depuis la liste ou depuis une notification)
  const ouvrirLead = (l: Lead) => {
    vider(); setLead(l); setComLead(l.commentaire ?? '')
    // 07/12/2026 : ce qui avait été rempli avant de programmer un rappel revient
    setF({ ...VIDE, prenom: l.contact_prenom ?? '', nom: l.contact_nom ?? '', telephone: telCompact(l.telephone), email: l.email ?? '', plaque: l.plaque ?? '', ...((l.brouillon?.f ?? {}) as Partial<typeof VIDE>) })
    if (l.brouillon?.decl) setDecl(l.brouillon.decl)
  }
  ouvrirLeadRef.current = ouvrirLead
  // 16/12/2026 : même client, autre voiture : nouveau dossier pré-rempli (nom, téléphone, e-mail, adresse), véhicule et sinistre vides.
  // Le serveur accepte jusqu'à MAX_DOSSIERS_CLIENT dossiers en cours par client ; ils restent liés par le téléphone et l'e-mail.
  const autreVoiture = (c: { prenom: string | null; nom: string | null; telephone: string | null; email: string | null; adresse: string | null }) => {
    vider()
    setF({ ...VIDE, prenom: c.prenom ?? '', nom: c.nom ?? '', telephone: telCompact(c.telephone ?? ''), email: c.email ?? '', adresse: c.adresse ?? '' })
    aller('nouveau')
  }
  const formulaire = (enModal: boolean) => (
      <div className={`card step-card${enModal ? ' ld-modal-carte' : ''}`}>
        {enModal ? <button type="button" className="ld-modal-x" aria-label="Fermer" disabled={busy} onClick={vider}>✕</button>
          : <button type="button" className="btn ghost small saisie-retour" onClick={() => (lead ? aller('leads') : aller('dossiers'))}>‹ {lead ? 'Leads' : 'Dossiers'}</button>}
        <h1>{enModal ? 'Créer le dossier' : 'Nouveau dossier'}</h1>
        {lead && <p className="sx-depuis">📣 Depuis un lead <b>{lead.source || 'publicité'}</b>{lead.campagne ? ` · ${lead.campagne}` : ''}. Complétez ce qui manque, puis enregistrez : le lead passe dans les dossiers.</p>}
                <div className="row2 saisie-noms">
          <label data-champ="nom" className={rouge('nom').trim()}>Nom *<input value={f.nom} autoFocus autoComplete="off" autoCapitalize="words" maxLength={120} disabled={busy} onChange={(e) => set('nom', e.target.value)} /></label>
          <label data-champ="prenom" className={rouge('prenom').trim()}>Prénom *<input value={f.prenom} autoComplete="off" autoCapitalize="words" maxLength={120} disabled={busy} onChange={(e) => set('prenom', e.target.value)} /></label>
        </div>
        <label data-champ="telephone" className={rouge('telephone').trim()}>Téléphone portable *<input value={f.telephone} type="tel" inputMode="tel" autoComplete="off" placeholder="06 12 34 56 78" maxLength={30} disabled={busy} onChange={(e) => set('telephone', e.target.value)} />
          {f.telephone.trim().length >= 6 && !telOk(f.telephone) && <span className="error" role="alert">Numéro français à 10 chiffres attendu.</span>}</label>
        <label data-champ="email" className={rouge('email').trim()}>E-mail *<input value={f.email} type="email" inputMode="email" autoCapitalize="none" autoComplete="off" placeholder="client@exemple.fr" maxLength={254} disabled={busy} onChange={(e) => set('email', e.target.value)} />
          {f.email.trim().length > 3 && !mailOk(f.email) && <span className="error" role="alert">Adresse e-mail incomplète.</span>}</label>
        <div style={{ marginTop: 14 }} data-champ="lieu" className={rouge('lieu').trim()}>
          <CommuneInput value={f.lieu} disabled={busy} requis label="Commune du logement" aide="Ville ou code postal du logement des travaux." onChange={(c) => setF((p) => ({ ...p, lieu: c.label, lieu_insee: c.insee }))} />
          {tente && manque.lieu && <span className="error" role="alert">{f.lieu.trim() ? LIEU_ERREUR : 'La commune du logement est obligatoire.'}</span>}
        </div>
        <QualifCee q={f.qualif} zone={zoneDe(f.lieu_insee)} disabled={busy} onChange={(q) => setF((p) => ({ ...p, qualif: q }))} />
        <details className="saisie-plus">
          <summary>Adresse complète <span className="muted small">(facultatif)</span></summary>
          <AdresseInput label="Adresse du logement (facultatif)" value={f.adresse} geo={f.lat != null} onChange={(a) => setF((p) => ({ ...p, adresse: a.adresse, lat: a.lat, lon: a.lon, insee: a.insee, commune: a.commune }))} />
        </details>
        {lead && enModal && <label className="ld-com-champ" style={{ marginTop: 14 }}>📝 Commentaire <span className="muted small">(facultatif : repris dans la messagerie du dossier)</span>
          <textarea rows={2} maxLength={2000} value={comLead} disabled={busy} placeholder="Ex. : rappeler après 18 h, a déjà un devis ailleurs…" onChange={(e) => setComLead(e.target.value)} /></label>}
        <input type="text" name="site" tabIndex={-1} autoComplete="off" value={site} onChange={(e) => setSite(e.target.value)} style={{ position: 'absolute', left: '-9999px', width: 1, height: 1 }} aria-hidden="true" />
        {attente && <p className="sx-attente" role="status">{attente}</p>}
        {err && <p className="error" role="alert">{err}</p>}
        {lead && enModal && <button type="button" className="btn ld-rp-rouge" disabled={busy} onClick={() => setRappelModal(true)}>📅 Programmer un rappel <span>(rien d’obligatoire : ce qui est rempli est gardé)</span></button>}
        <button type="button" className="btn primary sticky" disabled={busy} onClick={() => void envoyer()}>{busy ? (attente ? 'En attente du réseau…' : 'Enregistrement…') : enModal ? '✅ Créer le dossier et envoyer au client' : 'Enregistrer et envoyer au client'}</button>
      </div>
  )
  if (vue === 'agenda') return <Shell large cloche={cloche} nav={{ ...nav, principe: () => ouvrirRdv() }}><AgendaSaisie key={agendaV} token={token} session={session} onOuvrir={ouvrir} onLeads={() => aller('leads')} onCreer={(q) => ouvrirRdv(q)} />
    {principe !== false && <RdvPrincipe dossiers={principe} onFermer={() => setPrincipe(false)} onValider={async (id, iso) => {
      await appel({ action: 'principe', token, session, id, quand: iso })
      memo.delete('liste'); setAgendaV((n) => n + 1)
    }} />}
    {rdvN !== false && <RdvNouveau quandInitial={rdvN.quand} dossiers={rdvN.dossiers} leads={rdvN.leads} onFermer={() => setRdvN(false)} onPrincipe={ouvrirPrincipe}
      onPose={(i) => { zoneAFocus = 'rdv'; aller('fiche', i) }}
      onRappelDossier={async (i, iso, prevenir) => { const r = await appel<{ email: boolean; sansEmail: boolean; silencieux?: boolean }>({ action: 'rappel', token, session, id: i, quand: iso, prevenir }); setAgendaV((n) => n + 1); return r }}
      onRappelLibre={async (c, iso, prevenir) => { const r = await appel<{ email: boolean; dossier?: string }>({ action: 'rappel_contact', token, session, ...c, quand: iso, prevenir }); setAgendaV((n) => n + 1); return r }}
      onRappelLead={async (l, iso, prevenir) => { await appel({ action: 'lead', token, session, id: l.id, quoi: 'etat', etat: 'rappeler', rappel: iso, prevenir }); leadsCache = leadsCache.map((y) => (y.id === l.id ? { ...y, etat: 'rappeler', next_callback_at: iso } : y)); window.dispatchEvent(new Event('saisie-leads')); setAgendaV((n) => n + 1) }} />}</Shell>
  // 10/12/2026 (SQL 150) : leads de recrutement, séparés des leads clients
  if (vue === 'messages') return <Shell large cloche={cloche} nav={nav}><Conversations token={token} session={session} onOuvrir={(i) => aller('chat', i)} /></Shell>
  if (vue === 'chat') return <Shell large cloche={cloche} nav={nav}><Chat token={token} session={session} id={id} onRetour={() => (profondeur() > 0 ? history.back() : aller('messages'))} onFiche={() => aller('fiche', id)} /></Shell>
  if (vue === 'recrutement') return <Shell large cloche={cloche} nav={nav}><Recrutement appel={(b) => appel({ ...b, token, session })} /></Shell>
  if (vue === 'dashboard') return <Shell large cloche={cloche} nav={nav}><Dashboard token={token} session={session} onOuvrir={ouvrir} vapid={config?.vapid ?? ''} aller={(v) => aller(v)} /></Shell>
  // 28/11/2026 : un lead s'ouvre dans une fenêtre par-dessus la liste, pré-remplie ; « Créer le dossier » → Dossiers, lien envoyé par SMS + e-mail
  if (vue === 'leads') return <Shell large cloche={cloche} nav={nav}><Leads token={token} session={session} onOuvrir={ouvrir} onCreer={ouvrirLead} />{lead && !fait && <div className="ld-modal" role="dialog" aria-modal="true" aria-label="Créer le dossier" onMouseDown={(e) => { if (e.target === e.currentTarget && !busy && !rappelModal) vider() }}>{formulaire(true)}</div>}
  {lead && rappelModal && <RappelLead nom={[lead.contact_prenom, lead.contact_nom].filter(Boolean).join(' ') || lead.telephone || 'Ce lead'} valeur={lead.next_callback_at} email={lead.email ?? null} onFermer={() => setRappelModal(false)}
    onValider={async (iso, prevenir) => {
      // 07/12/2026 : on programme le rappel SANS rien exiger ; le formulaire et le commentaire sont gardés sur le lead
      const l = lead, brouillon = { f: Object.fromEntries(Object.entries(f).filter(([, v]) => v !== '' && v !== null && !(Array.isArray(v) && !v.length))), decl }
      await majLead(token, session, l.id, { etat: 'rappeler', next_callback_at: iso }, { quoi: 'etat', etat: 'rappeler', rappel: iso, prevenir })
      if (comLead.trim() !== (l.commentaire ?? '').trim()) await majLead(token, session, l.id, { commentaire: comLead.trim() || null }, { quoi: 'commentaire', texte: comLead.trim() }).catch(() => undefined)
      await majLead(token, session, l.id, { brouillon }, { quoi: 'brouillon', brouillon }).catch(() => undefined)
      vider()
    }} />}</Shell>
  if (vue === 'dossiers') return <Shell large cloche={cloche} nav={nav}>{annonce && <div className="ld-annonce" role="status"><span>{annonce}</span><button type="button" aria-label="Fermer" onClick={() => setAnnonce('')}>✕</button></div>}{!grandEcran() && <div className="sb-notif"><Notifications token={token} session={session} vapid={config?.vapid ?? ''} simple /></div>}<Recherche token={token} session={session} onOuvrir={ouvrir} /></Shell>
  if (vue === 'fiche') return <Shell large cloche={cloche} nav={nav}><FicheClient token={token} session={session} id={id} onAutreVoiture={autreVoiture} onOuvrir={(i) => aller('fiche', i)} onRetour={() => (profondeur() > 0 ? history.back() : aller('dossiers'))} /></Shell>

  if (fait) return (
    <Shell cloche={cloche} nav={nav}>
      <div className="card step-card">
        <div className="done-head" role="status"><h1>Dossier enregistré ✓</h1></div>
        {fait.numero && <p className="done-date">Dossier {fait.numero}</p>}
        <p className="done-text">{fait.envoi === 'en cours' ? <>Le lien de son espace part au client <b>par SMS et par e-mail</b> : il y envoie son avis d’impôt, son attestation et ses photos.</>
          : fait.envoi === 'email+sms' ? <>Le client a reçu le lien de son espace <b>par SMS et par e-mail</b> pour envoyer son avis d’impôt, son attestation et ses photos.</>
          : fait.envoi === 'non envoyé' ? <>Le dossier est enregistré, mais le lien n’a pas pu être envoyé au client : l’équipe Eco Habitat s’en occupe.</>
          : <>Le client a reçu le lien de son espace par {fait.envoi === 'email' ? 'e-mail' : 'SMS'}.</>}</p>
        <p className="done-text muted small">L’équipe Eco Habitat prend le relais.</p>
        <button type="button" className="btn primary" onClick={vider}>Nouveau dossier</button>
        {lead ? <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { vider(); aller('leads') }}>Retour aux leads</button>
          : <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => aller('dossiers')}>Voir les dossiers</button>}
      </div>
    </Shell>
  )

  return <Shell cloche={cloche} nav={nav}>{formulaire(false)}</Shell>
}

function CodeAcces({ token, longueur, onOk }: { token: string; longueur: number; onOk: (v: { session: string; exp: number }) => void }) {
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  async function valider(c: string) {
    setBusy(true); setErr('')
    try { const v = await appel<{ session: string; exp: number }>({ action: 'login', token, code: c }); memoriserLongueur(c.length); setBusy(false); onOk(v); return }
    catch (e) {
      // 16/12/2026 (propriétaire : « le code doit ouvrir le bon lien ») : le code d'un AUTRE lien de saisie, tapé ici (app installée,
      // notification, ancienne page restée en mémoire qui renvoie sur le dernier lien), ouvre ce lien-là au lieu de « Code incorrect ».
      if ((e as Error & { status?: number }).status === 401) {
        try { const url = await accesParCode(c); if (!url.includes(`/${token}/`)) { location.assign(url + location.search); return } } catch { /* vraiment faux : message ci-dessous */ }
      }
      setErr((e as Error).message); setCode('')
    }
    setBusy(false)
  }
  // 11/12/2026 : envoi automatique à la longueur du code (4 à 8 chiffres), plus « au 4e chiffre » ; longueur inconnue → après une pause
  useEffect(() => {
    if (busy || !envoiApresPause(code, longueur)) return
    const t = window.setTimeout(() => void valider(code), CODE_PAUSE_MS)
    return () => window.clearTimeout(t)
  }, [code, busy, longueur]) // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card step-card saisie-code">
      <h1>Code d’accès</h1>
      <p className="muted small" style={{ margin: 0 }}>Entrez le code pour accéder aux dossiers.</p>
      {/* 16/12/2026 : plus de type="password" : l'iPhone (Trousseau) proposait d'y remettre l'ANCIEN code enregistré, envoyé tout seul au
          4e chiffre → « Code incorrect » sans rien avoir tapé. Champ texte masqué en CSS (.code-masque), que le Trousseau ignore. */}
      <input className="code-masque" value={code} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" autoCorrect="off" spellCheck={false} name="code-saisie" maxLength={8} autoFocus disabled={busy} aria-label="Code d’accès"
        onChange={(e) => { const c = e.target.value.replace(/\D/g, ''); setCode(c); if (codeComplet(c, longueur)) void valider(c) }} onKeyDown={(e) => { if (e.key === 'Enter' && code.length >= 4) void valider(code) }} />
      {err && <p className="error" role="alert">{err}</p>}
      <button type="button" className="btn primary" disabled={busy || code.length < 4} onClick={() => void valider(code)}>{busy ? 'Vérification…' : 'Entrer'}</button>
      {versionLisible() && <p className="version-app">Version du {versionLisible()}</p>}
    </div>
  )
}

// Filtres de la liste (26/11/2026) : où en est chaque client, dans les mots du bureau
type Filtre = { cle: string; nom: string; aide: string; ic: string; ton: string; test: (d: Ligne, e?: EtatPieces) => boolean }
const ouvert = (d: Ligne) => !['Annulé', 'Clos', 'Payé'].includes(d.statut)
const accepte = (e: string) => e === 'acceptation' || e === 'signature' || e === 'intervention'
const rgAEnvoyer = (d: Ligne) => ouvert(d) && etapeValide(d.etape_bureau) === 'attente_verif_rg'
const aAppeler = (d: Ligne) => ouvert(d) && accepte(etapeValide(d.etape_bureau)) && !d.date_intervention
// 16/12/2026 (propriétaire : « des beaux filtres avec des beaux boutons ») : une tuile par étape, icône + couleur + nombre en gros
const FILTRES: Filtre[] = [
  { cle: '', nom: 'Tous', ic: '📁', ton: 'tous', aide: 'Tous les dossiers', test: () => true },
  { cle: 'a_traiter', nom: 'À traiter', ic: '🔥', ton: 'attente_verif_rg', aide: 'Documents à envoyer à Réseau Glace + clients acceptés à appeler', test: (d) => rgAEnvoyer(d) || aAppeler(d) },
  { cle: 'nouveaux', nom: 'Nouveaux', ic: '🆕', ton: 'nouveau', aide: 'Dossier créé, lien pas encore envoyé', test: (d) => ouvert(d) && etapeValide(d.etape_bureau) === 'nouveau' },
  { cle: 'lien', nom: 'En attente docs', ic: '📄', ton: 'attente_documents', aide: 'Le client a reçu son lien mais n’a pas encore envoyé avis d’impôt + attestation', test: (d) => ouvert(d) && etapeValide(d.etape_bureau) === 'attente_documents' },
  { cle: 'rg_complet', nom: 'Complet · à envoyer à RG', ic: '🟢', ton: 'intervention', aide: 'Tout est reçu (avis d’impôt, attestation, photos, kilométrage) : à envoyer à Réseau Glace', test: (d, e) => ouvert(d) && ETAPES_AVANT_RG.includes(etapeValide(d.etape_bureau)) && e?.pieces === 'complet' },
  { cle: 'rg_a_envoyer', nom: 'À envoyer à Réseau Glace', ic: '📨', ton: 'attente_verif_rg', aide: 'Avis d’impôt + attestation reçues, pas encore chez Réseau Glace', test: rgAEnvoyer },
  { cle: 'rg', nom: 'Chez Réseau Glace', ic: '🏢', ton: 'chez_rg', aide: 'Réseau Glace a le dossier, en attente de l’accord de l’assurance', test: (d) => ouvert(d) && etapeValide(d.etape_bureau) === 'chez_rg' },
  { cle: 'complement', nom: 'Compléments demandés', ic: '❓', ton: 'complement', aide: 'L’assurance ou le client attend quelque chose', test: (d) => ouvert(d) && etapeValide(d.etape_bureau) === 'complement' },
  { cle: 'a_appeler', nom: 'Acceptés · à appeler', ic: '📞', ton: 'acceptation', aide: 'L’assurance a accepté, aucune date d’intervention', test: aAppeler },
  { cle: 'planifies', nom: 'Planifiés', ic: '📅', ton: 'intervention_planifiee', aide: 'Une date d’intervention est fixée', test: (d) => ouvert(d) && (['intervention_planifiee', 'intervention_en_cours'].includes(etapeValide(d.etape_bureau)) || (accepte(etapeValide(d.etape_bureau)) && !!d.date_intervention)) },
  { cle: 'facturer', nom: 'À facturer', ic: '🧾', ton: 'attente_facturation', aide: 'Intervention faite, facturation de l’assurance', test: (d) => ouvert(d) && ['intervention_terminee', 'attente_facturation'].includes(etapeValide(d.etape_bureau)) },
  { cle: 'paye', nom: 'Terminé · payé', ic: '✅', ton: 'termine_paye', aide: 'L’assurance nous a payés (encaissé)', test: (d) => etapeValide(d.etape_bureau) === 'termine_paye' },
]

// 09/12/2026 (demande du propriétaire : « ça devrait être des filtres, pas des notifications ») : où en sont les pièces du client.
// Dossiers dont le lien est parti (30 derniers jours, avant la pose). Pré-complet = avis d’impôt + attestation ; complet = + kilométrage + photos.
type EtatPieces = { pieces: 'rien' | 'partiel' | 'precomplet' | 'complet'; ouvert: boolean }
const PFILTRES: { cle: string; nom: string; aide: string; test: (e: EtatPieces) => boolean }[] = [
  { cle: 'p_pas_ouvert', nom: 'Lien pas ouvert', aide: 'Le client n’a jamais ouvert son lien', test: (e) => !e.ouvert && e.pieces === 'rien' },
  { cle: 'p_rien', nom: 'Ouvert · rien envoyé', aide: 'Le client a ouvert son lien mais n’a rien envoyé', test: (e) => e.ouvert && e.pieces === 'rien' },
  { cle: 'p_manque', nom: 'Documents manquants', aide: 'Le client a envoyé quelque chose, mais pas l’avis d’impôt ET l’attestation', test: (e) => e.pieces === 'partiel' },
  { cle: 'p_precomplet', nom: 'Pré-complet · manque photos / km', aide: 'Avis d’impôt + attestation reçues, il manque le kilométrage ou des photos', test: (e) => e.pieces === 'precomplet' },
  { cle: 'p_complet', nom: 'Complet', aide: 'Avis d’impôt, attestation, kilométrage et photos reçus', test: (e) => e.pieces === 'complet' },
]

function Recherche({ token, session, onOuvrir }: { token: string; session: string; onOuvrir: (id: string) => void }) {
  const [etats, setEtats] = useState<Map<string, EtatPieces>>(() => new Map(Object.entries(garde<Record<string, EtatPieces>>('pieces') ?? {})))
  const [liste, setListe] = useState<Ligne[] | null>(() => garde<Ligne[]>('liste'))
  useEffect(() => surMajBdg((m) => setListe((l) => (l ? l.map((x) => (x.id === m.id ? { ...x, verif_bdg: m.v as Ligne['verif_bdg'] } : x)) : l))), [])   // 16/12/2026 : Vérif BDG en direct
  const [vueRG, setVueRG] = useVueRG()   // 15/12/2026 : dossiers prêts pour Réseau Glace regroupés en haut, ou à leur place
  const [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [filtre, setFiltre] = useState(() => { const f = new URLSearchParams(location.search).get('f') ?? (garde<string>('filtre') ?? ''); return f === 'rg_prets' || FILTRES.some((x) => x.cle === f) || PFILTRES.some((x) => x.cle === f) ? f : '' })
  const champ = useRef<HTMLInputElement>(null)
  // 09/12/2026 : notification « N clients : documents pas reçus » → seulement ces dossiers, avec un bandeau « Tout afficher »
  const [sel, setSel] = useState<Selection | null>(() => { const x = selectionDeLUrl(location.search); return x?.v === 'dossiers' ? x : null })
  useEffect(() => {
    const lire = () => appel<{ dossiers: Ligne[] }>({ action: 'liste', token, session }).then((r) => { memo.set('liste', r.dossiers); setListe(r.dossiers) }).catch((e: Error) => { if (!memo.has('liste')) setErr(e.message) })
    const lireP = () => appel<{ etats: ({ id: string } & EtatPieces)[] }>({ action: 'pieces_etat', token, session }).then((r) => { const o = Object.fromEntries(r.etats.map(({ id, ...e }) => [id, e])); memo.set('pieces', o); setEtats(new Map(Object.entries(o))) }).catch(() => undefined)
    lire(); lireP()
    const chercher = () => { champ.current?.focus(); champ.current?.scrollIntoView({ block: 'center' }) }
    const t = window.setInterval(() => { if (!document.hidden) { lire(); lireP() } }, 60_000)
    window.addEventListener('saisie-chercher', chercher); window.addEventListener('saisie-message', lire)
    return () => { window.clearInterval(t); window.removeEventListener('saisie-chercher', chercher); window.removeEventListener('saisie-message', lire) }
  }, [token, session])
  const choisir = (f: string) => { memo.set('filtre', f); setFiltre(f) }
  const PF = PFILTRES.find((x) => x.cle === filtre)
  const FR = filtre === 'rg_prets' ? { cle: 'rg_prets', nom: 'Prêts pour Réseau Glace', aide: 'Avis d’impôt + attestation reçues (🟢 complet : + photos et kilométrage), pas encore envoyés à Réseau Glace. Les complets d’abord.', test: (d: Ligne) => pret(d) > 0 } : null
  const F = FR ?? (PF ? { cle: PF.cle, nom: PF.nom, aide: PF.aide, test: (d: Ligne) => { const e = etats.get(d.id); return !!e && PF.test(e) } } : (() => { const x = FILTRES.find((y) => y.cle === filtre) ?? FILTRES[0]!; return { ...x, test: (d: Ligne) => x.test(d, etats.get(d.id)) } })())
  // 12/12/2026 : dossiers prêts pour Réseau Glace (avis d’impôt + attestation ; complet = + photos + kilométrage), pas encore envoyés : ils remontent en haut
  const pret = (d: Ligne): 0 | 1 | 2 => { if (!ouvert(d) || !ETAPES_AVANT_RG.includes(etapeValide(d.etape_bureau))) return 0; const e = etats.get(d.id)?.pieces; return e === 'complet' ? 2 : e === 'precomplet' || etapeValide(d.etape_bureau) === 'attente_verif_rg' ? 1 : 0 }
  const vus = (liste ?? []).filter((d) => correspond(d, q) && (sel ? sel.ids.includes(d.id) : F.test(d))).map((d, i) => ({ d, i, p: vueRG === 'groupee' ? pret(d) : 0 })).sort((a, b) => b.p - a.p || a.i - b.i).map((x) => x.d)
  const prets = (liste ?? []).filter((d) => pret(d) > 0)
  const nComplets = prets.filter((d) => pret(d) === 2).length
  return (
    <div className="card step-card sx-liste">
      <div className="sx-titre"><h1>Dossiers</h1>{liste && <span className="muted">{vus.length} sur {liste.length}</span>}</div>
      <input ref={champ} type="search" value={q} placeholder="🔎 Nom, prénom, téléphone, e-mail, plaque, n° de dossier…" aria-label="Rechercher" onChange={(e) => setQ(e.target.value)} />
      {liste && <div className="sx-tuiles" role="group" aria-label="Filtrer les dossiers par étape">
        {FILTRES.map((x) => {
          const n = liste.filter((d) => x.test(d, etats.get(d.id))).length
          return <button key={x.cle} type="button" title={x.aide} className={`sx-tuile t-${x.ton}${filtre === x.cle ? ' actif' : ''}${!n && x.cle ? ' vide' : ''}${x.cle === 'a_traiter' && n ? ' chaud' : ''}`} aria-pressed={filtre === x.cle} onClick={() => choisir(filtre === x.cle ? '' : x.cle)}>
            <span className="sx-tuile-ic" aria-hidden="true">{x.ic}</span><b className="sx-tuile-n">{n}</b><span className="sx-tuile-nom">{x.nom}</span></button>
        })}
      </div>}
      {liste && etats.size > 0 && <div className="sx-filtres sx-pieces" role="group" aria-label="Pièces du client">
        <span className="sx-pieces-t">📄 Pièces du client</span>
        {PFILTRES.map((x) => {
          const n = liste.filter((d) => { const e = etats.get(d.id); return !!e && x.test(e) }).length
          return <button key={x.cle} type="button" title={x.aide} className={`sx-filtre${filtre === x.cle ? ' actif' : ''}${!n ? ' vide' : ''}`} aria-pressed={filtre === x.cle} onClick={() => choisir(filtre === x.cle ? '' : x.cle)}><span>{x.nom}</span><b>{n}</b></button>
        })}
      </div>}
      {liste && prets.length > 0 && !q && <button type="button" className={`rg-bandeau${filtre === 'rg_prets' ? ' actif' : ''}`} onClick={() => choisir(filtre === 'rg_prets' ? '' : 'rg_prets')}>
        <span className="rg-bandeau-ic" aria-hidden="true">📨</span>
        <span><b>{prets.length} dossier{prets.length > 1 ? 's' : ''} prêt{prets.length > 1 ? 's' : ''} à envoyer à Réseau Glace</b>
          <small>{nComplets ? `🟢 ${nComplets} complet${nComplets > 1 ? 's' : ''}` : ''}{nComplets && prets.length - nComplets ? ' · ' : ''}{prets.length - nComplets ? `🟡 ${prets.length - nComplets} avec avis d’impôt + attestation` : ''}</small></span>
        <span className="rg-bandeau-voir">{filtre === 'rg_prets' ? 'Tout afficher' : 'Voir'}</span>
      </button>}
      {liste && prets.length > 0 && !q && filtre !== 'rg_prets' && <ChoixVueRG vue={vueRG} onChange={setVueRG} />}
      {sel && <div className="ld-annonce sx-selection" role="status"><span>{texteSelection(sel)}</span><button type="button" onClick={() => { setSel(null); history.replaceState(history.state, '', location.pathname) }}>Tout afficher</button></div>}
      {filtre && !sel && <p className="muted small sx-aide">{F.aide}</p>}
      {err && <p className="error" role="alert">{err}</p>}
      {!liste && !err && <p className="muted">Chargement…</p>}
      {liste && vus.length === 0 && <p className="muted">{liste.length ? (q ? 'Aucun client ne correspond.' : 'Aucun dossier ici 👍') : 'Aucun dossier pour l’instant.'}</p>}
      <ul className="saisie-liste">
        {vus.map((d) => (
          <li key={d.id} className={`sx-ligne-e e-${etapeValide(d.etape_bureau)}${pret(d) === 2 ? ' rg-flash complet' : pret(d) === 1 ? ' rg-flash' : ''}`}><button type="button" onClick={() => onOuvrir(d.id)}>
            <span><b>{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || 'Client'}</b><span className="muted small">{d.numero} · {dateFr(d.created_at)}{d.client_telephone ? ` · ${telFr(d.client_telephone)}` : ''}{d.plaque ? ` · ${d.plaque}` : ''}{d.date_intervention ? ` · 📅 ${dateFr(d.date_intervention)}${d.heure_intervention ? ` ${d.heure_intervention.slice(0, 5)}` : ''}` : ''}</span></span>
            {d.verif_bdg && <span className={`rg-badge bdg v-${d.verif_bdg}`}>{VERIF_BDG[d.verif_bdg].ic} {VERIF_BDG[d.verif_bdg].nom}</span>}
            {d.cession_signee === false && !d.date_intervention && <span className="rg-badge cession" title="Recontacter le client pour signer la cession de créance">✍️ Cession à faire signer</span>}
            {pret(d) === 2 ? <span className="rg-badge complet" title="Avis d’impôt, attestation, photos et kilométrage reçus">🟢 Complet · à envoyer</span> : pret(d) === 1 ? <span className="rg-badge" title="Avis d’impôt + attestation reçues">🟡 Avis d’impôt + attestation · à envoyer</span> : <span className="rg-fin">{d.alerte_plaque && <span className="rg-mini alerte" title={d.alerte_plaque}>⚠️ Plaque</span>}{etats.get(d.id)?.pieces === 'complet' && <span className="rg-mini" title="Avis d’impôt, attestation, photos et kilométrage reçus">✓ Complet</span>}<EtapeChip etape={d.etape_bureau} /></span>}
          </button></li>
        ))}
      </ul>
    </div>
  )
}

/** Onglet « Agenda » (26/11/2026) : l'agenda du CRM, à l'identique, lu par le serveur de la saisie */
function AgendaSaisie({ token, session, onOuvrir, onLeads, onCreer }: { token: string; session: string; onOuvrir: (id: string) => void; onLeads?: () => void; onCreer?: (quand?: Date) => void }) {
  const ouvrirRef = useRef(onOuvrir); ouvrirRef.current = onOuvrir
  const leadsRef = useRef(onLeads); leadsRef.current = onLeads
  const creerRef = useRef(onCreer); creerRef.current = onCreer
  const source = useMemo<AgendaSource>(() => ({
    charger: (du, au) => appel<{ lignes: unknown[]; noms: Record<string, string>; profils: { id: string; nom: string }[]; rappels?: RappelAgenda[] }>({ action: 'agenda', token, session, du, au }),
    ouvrir: (id) => ouvrirRef.current(id),
    leads: () => leadsRef.current?.(),
    // 12/12/2026 : comme Google Agenda — créer (bouton ou clic dans la grille), déplacer (glisser-déposer), supprimer
    creer: (quand) => creerRef.current?.(quand),
    deplacer: async (r, quand, prevenir) => {
      const iso = quand.toISOString()
      if (r.type === 'principe' && r.dossier_id) await appel({ action: 'principe', token, session, id: r.dossier_id, quand: iso })
      else if (r.type === 'dossier' && r.dossier_id) {   // nouveau rappel, puis l'ancien est retiré (déplacer = remplacer)
        await appel({ action: 'rappel', token, session, id: r.dossier_id, quand: iso, prevenir })
        await appel({ action: 'rappel_annuler', token, session, id: r.dossier_id, rappel: r.id.replace(/^d-/, '') }).catch(() => undefined)
      }
      else if (r.type === 'lead' && r.lead_id) { await appel({ action: 'lead', token, session, id: r.lead_id, quoi: 'etat', etat: 'rappeler', rappel: iso, prevenir }); leadsCache = leadsCache.map((y) => (y.id === r.lead_id ? { ...y, next_callback_at: iso } : y)) }
      else throw new Error('Ce rendez-vous ne peut pas être déplacé ici.')
    },
    supprimer: async (r) => {
      if (r.type === 'principe' && r.dossier_id) await appel({ action: 'principe', token, session, id: r.dossier_id, quand: null })
      else if (r.type === 'dossier' && r.dossier_id) await appel({ action: 'rappel_annuler', token, session, id: r.dossier_id, rappel: r.id.replace(/^d-/, '') })
      else throw new Error('Ce rendez-vous ne peut pas être supprimé ici.')
    },
  }), [token, session])
  return <div className="sx-agenda"><MemoryRouter><Agenda source={source} /></MemoryRouter></div>
}

// ===== Leads des publicités Meta / Google (26/11/2026) =====
export interface Lead { id: string; contact_prenom: string | null; contact_nom: string | null; telephone: string | null; email: string | null; plaque: string | null; ville: string | null; code_postal: string | null
  source: string | null; campagne: string | null; annonce: string | null; formulaire: string | null; plateforme: string | null; vehicule: string | null; dommage: string | null; notes: string | null
  statut: string; etat?: string; next_callback_at?: string | null; dossier_id?: string | null; call_count: number; last_call_at: string | null; demande_at: string | null; created_at: string
  dossier_etape?: string | null; dossier_numero?: string | null
  /** 07/12/2026 (SQL 141) : commentaire du bureau ; brouillon du formulaire gardé quand on programme un rappel */ commentaire?: string | null; brouillon?: { f?: Record<string, unknown>; decl?: '' | 'oui' | 'non' } | null }
let leadsCache: Lead[] = []
const abonnesLeads = new Set<(l: Lead[]) => void>()
let leadsLu = 0
function lireLeads(token: string, session: string) {
  leadsLu = Date.now()
  void appel<{ leads: Lead[] }>({ action: 'leads', token, session }).then((r) => { leadsCache = r.leads; abonnesLeads.forEach((f) => f(r.leads)) }).catch(() => undefined)
}
function useLeads(token: string, session: string): Lead[] {
  const [l, setL] = useState<Lead[]>(leadsCache)
  useEffect(() => {
    if (!session) return
    abonnesLeads.add(setL)
    if (Date.now() - leadsLu > 20_000) lireLeads(token, session)
    const t = window.setInterval(() => { if (!document.hidden) lireLeads(token, session) }, 60_000)
    const local = () => setL([...leadsCache])
    window.addEventListener('saisie-leads', local)
    return () => { abonnesLeads.delete(setL); window.clearInterval(t); window.removeEventListener('saisie-leads', local) }
  }, [token, session])
  return l
}
/** « +33 6 12 34 56 78 » → « 0612345678 » (format du formulaire) */
const telCompact = (t: string | null) => { const c = (t ?? '').replace(/\D/g, '').replace(/^0033/, '0').replace(/^33(?=\d{9}$)/, '0'); return /^0\d{9}$/.test(c) ? c : (t ?? '') }
/** 07/12/2026 : modifie un lead à l'écran tout de suite, puis au serveur (réessaie tant que le réseau manque) */
async function majLead(token: string, session: string, id: string, ecran: Partial<Lead>, corps: Record<string, unknown>): Promise<void> {
  const avant = leadsCache
  leadsCache = leadsCache.map((y) => (y.id === id ? { ...y, ...ecran } : y)); window.dispatchEvent(new Event('saisie-leads'))
  for (let essai = 0; essai < 40; essai++) {
    try { await appel({ action: 'lead', token, session, id, ...corps }); return }
    catch (e) {
      const st = (e as { status?: number }).status ?? 0
      if (st !== 0 && st < 500 || essai >= 3 && st >= 500) { leadsCache = avant; window.dispatchEvent(new Event('saisie-leads')); throw e }
      await attendreReseau(Math.min(15_000, 3000 + essai * 2000))
    }
  }
}
/** Fenêtre « Commentaire » d'un lead (07/12/2026) : repris dans la messagerie quand le dossier est créé */
function CommentaireLead({ nom, valeur, onValider, onFermer }: { nom: string; valeur: string; onValider: (t: string) => Promise<void>; onFermer: () => void }) {
  const [t, setT] = useState(valeur), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function ok() { setBusy(true); setErr(''); try { await onValider(t.trim()); onFermer() } catch (e) { setErr((e as Error).message || 'Enregistrement impossible.') } setBusy(false) }
  return (
    <div className="ld-rp-fond" role="presentation" onClick={(e) => { e.stopPropagation(); if (!busy) onFermer() }}>
      <div className="ld-rp" role="dialog" aria-modal="true" aria-label="Commentaire" onClick={(e) => e.stopPropagation()}>
        <h3>📝 Commentaire</h3>
        <p className="muted">{nom} : notez ce qu’il faut savoir. Il sera repris dans la messagerie du dossier quand le dossier sera créé.</p>
        <textarea className="ld-com-txt" rows={4} maxLength={2000} autoFocus value={t} placeholder="Ex. : rappeler après 18 h, a déjà un devis ailleurs…" onChange={(e) => setT(e.target.value)} />
        {err && <p className="error" role="alert">{err}</p>}
        <div className="ld-rp-act"><button type="button" className="btn ghost" disabled={busy} onClick={onFermer}>Annuler</button><button type="button" className="btn primary" disabled={busy} onClick={() => void ok()}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>
      </div>
    </div>)
}
const SOURCE_LEAD = (s: string | null): [string, string] => (/google/i.test(s ?? '') ? ['Google', 'google'] : /meta|facebook|instagram/i.test(s ?? '') ? ['Meta', 'meta'] : /site/i.test(s ?? '') ? ['Site', 'site'] : /direct/i.test(s ?? '') ? ['Direct', 'autre'] : [(s ?? '').replace(/^LeadGold\s*·\s*/i, '') || 'Autre', 'autre'])
const ETAT_LEAD: Record<string, string> = { Nouveau: 'À appeler', 'À rappeler': 'À rappeler', Contacté: 'Appelé', Injoignable: 'Pas de réponse', Intéressé: 'Intéressé', 'RDV pris': 'RDV pris', Perdu: 'Pas intéressé' }

function Leads({ token, session, onCreer, onOuvrir }: { token: string; session: string; onCreer: (l: Lead) => void; onOuvrir?: (id: string) => void }) {
  leadsStatsAcces = { token, session }
  const l = useLeads(token, session)
  const [onglet, setOnglet] = useState<'a' | 'perdus' | 'dossiers' | 'stats'>('a')
  // 09/12/2026 : notification « N leads reçus cette nuit » → seulement ces leads, avec un bandeau « Tout afficher »
  const [sel, setSel] = useState<Selection | null>(() => { const x = selectionDeLUrl(location.search); return x?.v === 'leads' ? x : null })
  const [filtreEtat, setFiltreEtat] = useState('')
  const [busy, setBusy] = useState(''), [err, setErr] = useState('')
  const [q, setQ] = useState('')
  const [rappelDe, setRappelDe] = useState<Lead | null>(null)   // 02/12/2026 : lead dont on choisit la date de rappel
  const [comDe, setComDe] = useState<Lead | null>(null)   // 07/12/2026 : lead dont on écrit le commentaire
  const [, setTic] = useState(0)   // l'heure du rappel arrive : la ligne se met à rebondir sans recharger
  useEffect(() => { const t = window.setInterval(() => setTic((n) => n + 1), 30_000); return () => window.clearInterval(t) }, [])
  const rappelLigne = (x: Lead) => (etatDe(x) === 'rappeler' && x.next_callback_at ? (new Date(x.next_callback_at).getTime() <= Date.now() ? ' ldl-rappel maintenant' : ' ldl-rappel') : '')
  // 28/11/2026 : mis à jour tout de suite à l'écran ; si le réseau manque (appel en cours), l'envoi au serveur est refait tout seul
  async function marquer(x: Lead, quoi: 'appele' | 'nrp' | 'perdu' | 'rouvrir' | 'ouvert' | 'etat', etat?: string, rappel?: string, prevenir?: boolean) {
    setErr('')
    const avant = leadsCache
    if (quoi !== 'ouvert') {
      // statut affiché tout de suite (liste de statuts, SQL 124)
      const nrp = (e?: string) => { const m = /^nrp(\d)$/.exec(e ?? ''); return `nrp${Math.min(5, m ? Number(m[1]) + 1 : 1)}` }
      const nouvel = quoi === 'etat' ? etat! : quoi === 'nrp' ? nrp(x.etat) : quoi === 'perdu' ? 'pas_interesse' : quoi === 'rouvrir' ? 'nouveau' : quoi === 'appele' && (x.etat ?? 'nouveau') === 'nouveau' ? 'appele' : x.etat ?? 'nouveau'
      const compte = quoi === 'appele'   // 09/12/2026 : seul « Appeler » (ou le numéro) compte un appel ; NRP a son propre compteur
      leadsCache = leadsCache.map((y) => (y.id === x.id ? { ...y, etat: nouvel, next_callback_at: nouvel === 'rappeler' ? rappel ?? y.next_callback_at : quoi === 'etat' ? null : y.next_callback_at, call_count: y.call_count + (compte ? 1 : 0), last_call_at: compte ? new Date().toISOString() : y.last_call_at } : y))
      window.dispatchEvent(new Event('saisie-leads'))
    }
    for (let essai = 0; essai < 40; essai++) {
      try { await appel({ action: 'lead', token, session, id: x.id, quoi, ...(quoi === 'etat' ? { etat, ...(rappel ? { rappel, prevenir: !!prevenir } : {}) } : {}) }); return }
      catch (e) {
        const st = (e as { status?: number }).status ?? 0
        if (st !== 0 && st < 500) { leadsCache = avant; window.dispatchEvent(new Event('saisie-leads')); setErr((e as Error).message); return }
        await attendreReseau(Math.min(15_000, 3000 + essai * 2000))
      }
    }
  }
  const etatDe = (x: Lead) => (x.dossier_id ? 'dossier' : x.etat ?? (x.statut === 'Perdu' ? 'pas_interesse' : 'nouveau'))
  const aTraiter = l.filter((x) => aCompter(etatDe(x))), perdus = l.filter((x) => ETAT[etatDe(x)]?.groupe === 'perdu'), enDossier = l.filter((x) => etatDe(x) === 'dossier')
  const FILTRES_ETAT: [string, string, (e: string) => boolean][] = [['', 'Tous', () => true], ['nouveau', 'À appeler', (e) => e === 'nouveau'], ['appele', 'Appelés', (e) => e === 'appele'], ['nrp', 'NRP', (e) => e.startsWith('nrp')], ['rappeler', 'À rappeler', (e) => e === 'rappeler'], ['reflechit', 'Réfléchit', (e) => e === 'reflechit']]
  const testEtat = FILTRES_ETAT.find((f) => f[0] === filtreEtat)?.[2] ?? (() => true)
  // 02/12/2026 : « Pas intéressé » (et les autres « perdus ») restent dans la liste, GRISÉS, à leur place ; seuls les dossiers créés partent
  const perdu = (x: Lead) => ETAT[etatDe(x)]?.groupe === 'perdu'
  // 02/12/2026 : demande arrivée le soir (20-22 h) ou la nuit, jamais appelée : en surbrillance et en tête tant qu'on n'a pas appuyé sur Appeler
  const prioritaire = (x: Lead) => { const c = new Date(x.demande_at ?? x.created_at); return x.call_count === 0 && !x.dossier_id && etatATraiter(etatDe(x)) && (fenetreLead(c) !== 'jour') && Date.now() - c.getTime() < 36 * 3600_000 }
  const vus = onglet === 'stats' ? [] : (sel ? l.filter((x) => sel.ids.includes(x.id)) : onglet === 'a' ? l.filter((x) => etatDe(x) !== 'dossier' && (filtreEtat === '' || testEtat(etatDe(x)))).sort((p1, p2) => Number(prioritaire(p2)) - Number(prioritaire(p1))) : onglet === 'dossiers' ? enDossier : perdus).filter((x) => !q.trim() || [x.contact_prenom, x.contact_nom, x.telephone, x.email, x.plaque, x.ville].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
  return (
    <div className="card step-card sx-liste ldx">
      <div className="sx-titre"><h1>Leads</h1><span className="ldx-sous">LeadGold · Meta, Google, site</span></div>
      <p className="ldx-aide">{onglet === 'dossiers' ? 'Touchez une ligne pour ouvrir le dossier. La couleur = l’état réel du dossier.' : 'Le plus récent en haut. Touchez une ligne : le dossier s’ouvre pré-rempli, complétez puis « Créer le dossier ». Liseré violet : rappel programmé ; rouge : l’heure du rappel est passée.'}</p>
      <div className="sx-filtres">
        <button type="button" className={`sx-filtre${onglet === 'a' ? ' actif' : ''}${aTraiter.length ? ' chaud' : ''}`} onClick={() => setOnglet('a')}><span>À appeler</span><b>{aTraiter.length}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'perdus' ? ' actif' : ''}`} onClick={() => setOnglet('perdus')}><span>Terminés</span><b>{perdus.length}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'dossiers' ? ' actif' : ''}`} onClick={() => setOnglet('dossiers')}><span>Dossiers créés</span><b>{enDossier.length}</b></button>
        <button type="button" className={`sx-filtre${onglet === 'stats' ? ' actif' : ''}`} onClick={() => setOnglet('stats')}><span>Statistiques</span></button>
      </div>
      {sel && onglet !== 'stats' && <div className="ld-annonce sx-selection" role="status"><span>{texteSelection(sel)}</span><button type="button" onClick={() => { setSel(null); history.replaceState(history.state, '', '?v=leads') }}>Tout afficher</button></div>}
      {onglet === 'a' && !sel && aTraiter.length > 0 && <div className="ld-etats" role="group" aria-label="Filtrer par statut">{FILTRES_ETAT.map(([cle, nom, t]) => { const n = l.filter((x) => etatATraiter(etatDe(x)) && t(etatDe(x))).length; return (cle === '' || n > 0) && <button key={cle} type="button" className={`ld-etat-f${filtreEtat === cle ? ' on' : ''}`} onClick={() => setFiltreEtat(cle)}>{nom} <b>{n}</b></button> })}</div>}
      {onglet === 'stats' && <><JourParJour charger={chargerJours} /><LeadsStats charger={chargerLeadsStats} /></>}
      {onglet !== 'stats' && l.length > 4 && <input type="search" value={q} placeholder="🔎 Nom, téléphone, e-mail, plaque…" aria-label="Rechercher un lead" onChange={(e) => setQ(e.target.value)} />}
      {err && <p className="error" role="alert">{err}</p>}
      {onglet !== 'stats' && vus.length === 0 && <p className="muted">{onglet === 'a' ? 'Aucun lead à appeler. Les leads LeadGold (Meta, Google, site) arrivent ici tout seuls, avec une notification.' : 'Aucun.'}</p>}
      {/* 28/11/2026 : en lignes (comme un tableau), le plus récent en haut ; la provenance en premier */}
      {vus.length > 0 && <div className={`ldl mode-${onglet}`} role="table" aria-label="Leads">
        <div className="ldl-l ldl-tete" role="row"><span>Provenance</span><span>Client</span><span>Téléphone</span><span>Demande</span><span>Reçu</span><span>{onglet === 'dossiers' ? 'État du dossier' : 'État'}</span><span /></div>
        {vus.map((x) => {
          const [src, cls] = SOURCE_LEAD(x.source)
          const nom = [x.contact_prenom, x.contact_nom].filter(Boolean).join(' ')
          const demande = [x.dommage, x.vehicule, [x.code_postal, x.ville].filter(Boolean).join(' ')].filter(Boolean).join(' · ')
          return (
            <div key={x.id} role="row" className={`ldl-l${onglet === 'a' || (onglet === 'dossiers' && x.dossier_id && onOuvrir) ? ' ld-clic' : ''}${etatDe(x) === 'nouveau' ? ' neuf' : ''}${onglet === 'a' && perdu(x) ? ' ldl-gris' : ''}${onglet === 'a' && prioritaire(x) ? ' ldl-prio' : ''}${onglet === 'a' ? rappelLigne(x) : ''}${onglet === 'dossiers' ? ` ldl-dos e-${etapeValide(x.dossier_etape)}` : ''}`} onClick={(e) => {
              if ((e.target as HTMLElement).closest('a,button,select')) return
              if (onglet === 'dossiers') { if (x.dossier_id && onOuvrir) onOuvrir(x.dossier_id); return }   // 02/12/2026 : toute la ligne ouvre le dossier
              if (onglet !== 'a') return
              void marquer(x, 'ouvert'); onCreer(x)
            }}>
              {/* 09/12/2026 : avatar (initiales) coloré selon la provenance ; la provenance passe en petite étiquette sous le nom */}
              <span className="ldl-src"><span className={`ld-av ${cls}`} aria-label={src}>{(((x.contact_prenom ?? '')[0] ?? '') + ((x.contact_nom ?? '')[0] ?? '')).toUpperCase() || (x.email ?? x.telephone ?? '?')[0]!.toUpperCase()}</span></span>
              <span className="ldl-nom"><b>{nom || x.email || x.plaque || 'Contact'}</b>{x.commentaire ? <small className="ldl-com" title={x.commentaire}>📝 {x.commentaire}</small> : null}{onglet === 'a' && prioritaire(x) ? <small className="ldl-prio-txt">🌙 Demande à {heureLead(new Date(x.demande_at ?? x.created_at))}{new Date(x.demande_at ?? x.created_at).toDateString() !== new Date().toDateString() ? ' hier' : ''} · à rappeler en priorité</small> : x.email && nom ? <small>{x.email}</small> : null}</span>
              <span className="ldl-tel">{x.telephone ? <a href={`tel:${telCompact(x.telephone)}`} onClick={(e) => { if (appelerRingover(x.telephone, lancerAppel)) e.preventDefault(); if (onglet === 'a') void marquer(x, 'appele') }}>{telFr(x.telephone)}</a> : <span className="ld-manque">pas de numéro</span>}
                {/* 02/12/2026 : nombre d'appels bien visible (+1 à chaque appui sur Appeler ou sur le numéro) */}
                <span key={x.call_count} className={`ldl-appels${x.call_count ? '' : ' zero'}`}>{x.call_count ? `📞 ${x.call_count} appel${x.call_count > 1 ? 's' : ''}` : 'Pas encore appelé'}</span></span>
              <span className="ldl-dem"><span className={`ld-src ${cls}`}>{src}</span>{demande ? <span className="ldl-dem-t">{demande}</span> : null}</span>
              <span className="ldl-quand" title={new Date(x.demande_at ?? x.created_at).toLocaleString('fr-FR')}>{ilYa(x.demande_at ?? x.created_at)}</span>
              <span className="ldl-etat">
                {etatDe(x) === 'dossier' ? (x.dossier_etape !== undefined ? <span className={`etape e-${etapeValide(x.dossier_etape)}`}>{nomEtape(x.dossier_etape)}</span> : <span className="ld-etat-sel g-gagne e-dossier">Dossier créé</span>) : <select className={`ld-etat-sel g-${ETAT[etatDe(x)]?.groupe ?? 'traiter'} e-${etatDe(x)}`} value={etatDe(x)} aria-label="Statut du lead" onClick={(e) => e.stopPropagation()} onChange={(e) => { if (e.target.value === 'rappeler') setRappelDe(x); else void marquer(x, 'etat', e.target.value) }}>
                  {ETATS.filter((e) => e.cle !== 'dossier').map((e) => <option key={e.cle} value={e.cle}>{e.nom}</option>)}
                </select>}
                {etatDe(x) === 'rappeler' && x.next_callback_at && <PastilleRappel iso={x.next_callback_at} onClick={() => setRappelDe(x)} />}
                {onglet === 'dossiers' && x.dossier_numero && <small className="muted">{x.dossier_numero}</small>}
              </span>
              <span className="ldl-act">
                {onglet === 'a' ? <>
                  {x.telephone && <a className="ldl-b appel" href={`tel:${telCompact(x.telephone)}`} aria-label="Appeler" title="Appeler" onClick={(e) => { if (appelerRingover(x.telephone, lancerAppel)) e.preventDefault(); void marquer(x, 'appele') }}><Phone aria-hidden="true" /><span className="ldl-b-txt">Appeler</span>{x.call_count > 0 && <span key={x.call_count} className="ldl-b-n" aria-label={`${x.call_count} appels`}>{x.call_count}</span>}</a>}
                  {/* 07/12/2026 : plus de bouton « Dossier » (toucher la ligne ouvre le dossier) ; « Programmer un rappel » en rouge + « Commentaire » */}
                  <button type="button" className="ldl-b ldl-rp-b" title="Programmer un rappel" onClick={() => setRappelDe(x)}><Calendar aria-hidden="true" /><span className="ldl-b-txt">{etatDe(x) === 'rappeler' && x.next_callback_at ? 'Modifier' : 'Rappel'}</span></button>
                  <button type="button" className={`ldl-b ldl-com-b${x.commentaire ? ' on' : ''}`} title="Commentaire" onClick={() => setComDe(x)}><span aria-hidden="true">📝</span><span className="ldl-b-txt">Commentaire</span></button>
                  <button type="button" className="ldl-b" title="Pas de réponse (NRP suivant)" aria-label="Pas de réponse" disabled={busy === x.id} onClick={() => void marquer(x, 'nrp')}><PhoneMissed aria-hidden="true" /><span className="ldl-b-txt">{niveauNrp(etatDe(x)) ? `NRP ${niveauNrp(etatDe(x))}` : 'NRP'}</span></button>
                  {perdu(x) ? <button type="button" className="ldl-b" title="Remettre à appeler" aria-label="Remettre à appeler" disabled={busy === x.id} onClick={() => void marquer(x, 'rouvrir')}><RotateCcw aria-hidden="true" /></button>
                    : <button type="button" className="ldl-b" title="Pas intéressé" aria-label="Pas intéressé" disabled={busy === x.id} onClick={() => void marquer(x, 'perdu')}><Ban aria-hidden="true" /></button>}
                </> : onglet === 'dossiers' ? (x.dossier_id && onOuvrir ? <button type="button" className="ldl-b ldl-voir" onClick={() => onOuvrir(x.dossier_id!)}>Ouvrir →</button> : null)
                : <button type="button" className="ldl-b" disabled={busy === x.id} onClick={() => void marquer(x, 'rouvrir')}><RotateCcw aria-hidden="true" /><span className="ldl-b-txt">Remettre</span></button>}
              </span>
            </div>
          )
        })}
      </div>}
      {comDe && <CommentaireLead nom={[comDe.contact_prenom, comDe.contact_nom].filter(Boolean).join(' ') || comDe.telephone || 'Ce lead'} valeur={comDe.commentaire ?? ''}
        onFermer={() => setComDe(null)} onValider={(t) => majLead(token, session, comDe.id, { commentaire: t || null }, { quoi: 'commentaire', texte: t })} />}
      {rappelDe && <RappelLead nom={[rappelDe.contact_prenom, rappelDe.contact_nom].filter(Boolean).join(' ') || rappelDe.telephone || 'Ce lead'} valeur={rappelDe.next_callback_at} email={rappelDe.email ?? null}
        onFermer={() => setRappelDe(null)} onValider={async (iso, prevenir) => { await marquer(rappelDe, 'etat', 'rappeler', iso, prevenir) }} />}
    </div>
  )
}

/** 12/12/2026 (demande du propriétaire) : dossier prêt pour Réseau Glace (avis d’impôt + attestation, encore mieux : complet).
 *  En haut de la fiche : ce qui est reçu, « Tout télécharger », « Copier les infos » et « Envoyé à Réseau Glace ». */
const ETAPES_AVANT_RG = ['nouveau', 'attente_documents', 'attente_verif_rg']
function etatPiecesFiche(f: Fiche) {
  const a = (q: string) => f.pieces.some((x) => x.quoi === q), ph = (s: string) => f.pieces.some((x) => x.quoi === 'photo' && x.slot === s)
  const cg = a('carte_grise'), att = a('attestation'), km = ph('cl_bris_3'), bris = ph('cl_bris_2'), face = ph('cl_bris_1')
  return { cg, att, km, bris, face, pret: cg && att, complet: cg && att && km && bris && face }
}
function EnvoiRG({ token, session, id, f, busy, onEnvoye }: { token: string; session: string; id: string; f: Fiche; busy: boolean; onEnvoye: () => void }) {
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [dl, setDl] = useState(false)
  const e = etatPiecesFiche(f), etape = etapeValide(f.etape ?? 'nouveau')
  if (!e.pret || !ETAPES_AVANT_RG.includes(etape)) return null
  const d = f.dossier
  const nomF = (s: string) => `${d.numero ?? 'dossier'} ${[d.client_nom, d.client_prenom].filter(Boolean).join(' ')} - ${s}`.replace(/[\\/:*?"<>|]/g, '').trim()
  // la dernière version de chaque pièce (avis d’impôt, attestation, photos du lien)
  const derniers = () => {
    const m = new Map<string, PieceFiche>()
    for (const p of [...f.pieces].sort((a, b) => (a.recu ?? '').localeCompare(b.recu ?? ''))) m.set(p.quoi === 'photo' ? p.slot ?? p.ref : p.quoi, p)
    return [...m.values()]
  }
  const nomDe = (p: PieceFiche) => (p.quoi === 'carte_grise' ? 'Avis d’impôt' : p.quoi === 'attestation' ? 'Attestation' : ({ cl_bris_1: 'Voiture de face', cl_bris_2: 'Photo du bris', cl_bris_3: 'Kilometrage' } as Record<string, string>)[p.slot ?? ''] ?? 'Photo')
  // 16/12/2026 (propriétaire) : un seul ZIP rangé (Documents / Photos du bris de glace / Fiche sinistre PDF), généré à la demande
  async function toutTelecharger() {
    setDl(true); setMsg(null)
    try {
      const pieces = []
      for (const p of derniers()) pieces.push({ quoi: p.quoi, slot: p.slot, blob: await telecharger(token, session, id, p.ref) })
      const x = d as typeof d & { rdv_adresse?: string | null; rdv_commune?: string | null; lieu_sinistre?: string | null }
      const z = await zipReseauGlace(pieces, {
        numero: d.numero, client: [d.client_nom?.toUpperCase(), d.client_prenom].filter(Boolean).join(' ') || 'Client', telephone: telFr(d.client_telephone) || null, email: d.client_email,
        adresse: d.client_adresse, adresseIntervention: adresseComplete({ rdv_adresse: x.rdv_adresse, rdv_commune: x.rdv_commune }) || null,
        plaque: d.plaque, vehicule: [d.marque, d.modele].filter(Boolean).join(' ') || null, vin: d.vin ?? null, assureur: d.assureur, contrat: d.n_contrat ?? null, sinistre: d.n_sinistre ?? null,
        dateSinistre: d.date_sinistre ? dateFr(d.date_sinistre) : null, declare: !!d.date_declaration, lieu: x.lieu_sinistre ?? null, elements: d.elements_endommages ?? [],
        circonstances: d.contexte_sinistre, rg: d.rg_dossier ?? null,
      })
      await enregistrer(z.blob, z.nom)
      setMsg({ ok: true, t: `ZIP prêt : ${z.n} pièce${z.n > 1 ? 's' : ''} + la fiche sinistre (PDF). Déposez-les dans le dossier Réseau Glace.` })
    } catch (er) { setMsg({ ok: false, t: (er as Error).message || 'Téléchargement impossible. Réessayez.' }) }
    setDl(false)
  }
  async function copierInfos() {
    const l = (k: string, v: unknown) => (v != null && String(v).trim() ? `${k} : ${String(v).trim()}` : null)
    const t = [l('Client', [d.client_prenom, d.client_nom].filter(Boolean).join(' ')), l('Téléphone', telFr(d.client_telephone)), l('E-mail', d.client_email), l('Adresse', d.client_adresse), l('Adresse d’intervention', adresseComplete({ rdv_adresse: (d as { rdv_adresse?: string | null }).rdv_adresse, rdv_commune: (d as { rdv_commune?: string | null }).rdv_commune })),
      l('Immatriculation', d.plaque), l('Véhicule', [d.marque, d.modele].filter(Boolean).join(' ')), l('VIN', d.vin), l('Assureur', d.assureur), l('N° de contrat', d.n_contrat), l('N° de sinistre', d.n_sinistre),
      l('Date du sinistre', d.date_sinistre ? dateFr(d.date_sinistre) : null), l('Circonstances', d.contexte_sinistre), l('Notre dossier', d.numero)].filter(Boolean).join('\n')
    try { await navigator.clipboard.writeText(t) } catch { const a = document.createElement('textarea'); a.value = t; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove() }
    setMsg({ ok: true, t: 'Infos copiées : collez-les dans Réseau Glace.' })
  }
  const puce = (ok: boolean, t: string) => <span className={ok ? 'rg-ok' : 'rg-manque'}>{ok ? '✓' : '✗'} {t}</span>
  return (
    <div id="zone-rg" className={`card step-card zone rg-pret${e.complet ? ' complet' : ''}`}>
      <h2>📤 Le dossier est-il envoyé à Réseau Glace ?</h2>
      <p className="muted small" style={{ margin: '0 0 6px' }}>{e.complet ? '🟢 Dossier complet : tout est prêt à envoyer.' : '🟡 Avis d’impôt + attestation reçues : on peut l’envoyer.'}</p>
      <div className="rg-puces">{puce(e.cg, 'Avis d’impôt')}{puce(e.att, 'Attestation')}{puce(e.bris, 'Photo du bris')}{puce(e.face, 'Voiture de face')}{puce(e.km, 'Kilométrage')}</div>
      <div className="rg-actions">
        <button type="button" className="btn" disabled={dl} onClick={() => void toutTelecharger()}>📥 {dl ? 'Préparation…' : 'Tout télécharger'}</button>
        <button type="button" className="btn" onClick={() => void copierInfos()}>📋 Copier les infos</button>
        <button type="button" className="btn primary" disabled={busy} onClick={onEnvoye}>✅ Oui, il est envoyé</button>
      </div>
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
    </div>)
}

/** Ouvre une pièce du client dans le lecteur intégré (même page ; on ferme pour revenir à la fiche) */
/** 02/12/2026 : le fichier d'une pièce. Accéléré : aperçu des photos en petite taille ; l’avis d’impôt / l'attestation
 *  sont téléchargées une seule fois (l'aperçu et la visionneuse partagent le même fichier). */
const fichiers = new Map<string, Promise<Blob>>()
function telecharger(token: string, session: string, id: string, ref: string, apercu = false): Promise<Blob> {
  const cle = `${id}:${ref}:${apercu && ref.startsWith('photo:') ? 'mini' : 'plein'}`
  let p = fichiers.get(cle)
  if (!p) {
    p = (async () => {
      const r = await fetch(FN_URL, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'piece', token, session, id, ref, apercu: apercu && ref.startsWith('photo:') }), cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Pièce indisponible.')
      const b = await r.blob()
      return b.type ? b : new Blob([b], { type: r.headers.get('content-type') ?? 'image/jpeg' })
    })()
    p.catch(() => fichiers.delete(cle))
    fichiers.set(cle, p)
  }
  return p
}
const chargerPiece = (token: string, session: string, id: string, ref: string) => telecharger(token, session, id, ref, true)
function voirPiece(token: string, session: string, id: string, ref: string, titre: string, sousTitre?: string, alerte?: boolean) {
  openViewer({ title: titre, sousTitre, alerte, load: async () => {
    const b = await telecharger(token, session, id, ref)
    return { url: URL.createObjectURL(b), mime: b.type, filename: `${titre}.${b.type.includes('pdf') ? 'pdf' : 'jpg'}` }
  } })
}

/** 15/12/2026 : adresse d'intervention, saisie à la main (saisie ou CRM). Jamais remplie d'office avec l'adresse de l’avis d’impôt. */
function AdresseRdv({ token, session, id, valeur, onFait }: { token: string; session: string; id: string; valeur: string | null; onFait: () => void }) {
  const [edit, setEdit] = useState(false)
  const [a, setA] = useState<AdresseChoisie | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const envoyer = async (x: AdresseChoisie | null) => {
    setBusy(true); setErr('')
    try {
      await appel({ action: 'adresse_rdv', token, session, id, adresse: x?.adresse ?? '', lat: x?.lat ?? null, lon: x?.lon ?? null, insee: x?.insee ?? null, commune: x?.commune ?? null })
      setEdit(false); setA(null); onFait()
    } catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  if (!edit) return (
    <div className="saisie-ligne adresse-rdv"><span className="muted">Adresse d’intervention</span>
      <span>{valeur || <span className="muted">À saisir</span>}</span>
      <button type="button" className="btn ghost small" onClick={() => { setA({ adresse: valeur ?? '', lat: null, lon: null, insee: null, commune: null, codePostal: null }); setEdit(true) }}>{valeur ? 'Modifier' : '＋ Saisir'}</button>
    </div>)
  return (
    <div className="adresse-rdv-edit">
      <AdresseInput value={a?.adresse ?? ''} geo={!!(a?.lat && a?.lon)} onChange={setA} />
      <div className="row-actions">
        <button type="button" className="btn primary small" disabled={busy || !(a?.adresse.trim())} onClick={() => void envoyer(a)}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button>
        {valeur && <button type="button" className="btn ghost small" disabled={busy} onClick={() => void envoyer(null)}>Effacer</button>}
        <button type="button" className="btn ghost small" disabled={busy} onClick={() => setEdit(false)}>Annuler</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
    </div>)
}

// 16/12/2026 : les autres dossiers du même client (même téléphone, 9 derniers chiffres, ou même e-mail), pris dans la liste déjà chargée
function AutresVoitures({ id, tel, email, onOuvrir }: { id: string; tel: string | null; email: string | null; onOuvrir?: (id: string) => void }) {
  const neuf = (tel ?? '').replace(/\D/g, '').slice(-9), mail = (email ?? '').trim().toLowerCase()
  const autres = (garde<Ligne[]>('liste') ?? []).filter((x) => x.id !== id && x.statut !== 'Annulé' && ((neuf.length === 9 && (x.client_telephone ?? '').replace(/\D/g, '').slice(-9) === neuf) || (!!mail && (x.client_email ?? '').trim().toLowerCase() === mail)))
  if (!autres.length) return null
  return (
    <div className="autres-voitures" role="group" aria-label="Autres voitures de ce client">
      <span className="muted small">🚗 Autres voitures de ce client :</span>
      {autres.map((x) => <button key={x.id} type="button" className="chip" onClick={() => onOuvrir?.(x.id)}>{[x.plaque, [x.marque, x.modele].filter(Boolean).join(' '), x.numero].filter(Boolean).join(' · ') || 'Dossier'}</button>)}
    </div>
  )
}

function FicheClient({ token, session, id, onRetour, onAutreVoiture, onOuvrir }: { token: string; session: string; id: string; onRetour: () => void
  onAutreVoiture?: (c: { prenom: string | null; nom: string | null; telephone: string | null; email: string | null; adresse: string | null }) => void; onOuvrir?: (id: string) => void }) {
  const [f, setFicheEtat] = useState<Fiche | null>(() => garde<Fiche>(`fiche:${id}`))
  const setFiche = useCallback((v: Fiche) => { memo.set(`fiche:${id}`, v); setFicheEtat(v) }, [id])
  const [err, setErr] = useState('')
  const [copie, setCopie] = useState(false)
  const [renvoi, setRenvoi] = useState<{ busy?: boolean; ok?: string; err?: string }>({})
  const [ouvre, setOuvre] = useState<null | 'espace' | 'docs'>(null)
  const cessionSaisie = useMemo(() => ({ lire: () => appel<{ signee: boolean | null }>({ action: 'cession', token, session, id }), repondre: async (v: boolean) => { await appel({ action: 'cession', token, session, id, valeur: v }) } }), [token, session, id])
  const charger = useCallback(() => appel<Fiche>({ action: 'fiche', token, session, id }).then(setFiche).catch((e: Error) => setErr(e.message)), [token, session, id, setFiche])
  useEffect(() => { const f = () => void charger(); window.addEventListener('cession-maj', f); return () => window.removeEventListener('cession-maj', f) }, [charger])
  useEffect(() => surMajBdg((m) => { if (m.id === id) void charger() }), [id, charger])   // 16/12/2026 : Vérif BDG en direct   // 15/12/2026 : bandeau cession à jour
  // 02/12/2026 : photos et documents du client en direct (sans recharger) : toutes les 8 s s'il y a une demande en attente, sinon toutes les 30 s
  const enAttente = !!f?.demandes?.some((x) => !x.recu)
  useEffect(() => {
    let vivant = true
    const lire = () => { if (document.hidden) return; void appel<{ pieces: PieceFiche[]; demandes: DemandeFiche[] }>({ action: 'pieces', token, session, id }).then((r) => {
      if (!vivant) return
      setFicheEtat((v) => { if (!v || (JSON.stringify(v.pieces) === JSON.stringify(r.pieces) && JSON.stringify(v.demandes ?? []) === JSON.stringify(r.demandes))) return v; const n = { ...v, pieces: r.pieces, demandes: r.demandes }; memo.set(`fiche:${id}`, n); return n })
    }).catch(() => undefined) }
    const t = setInterval(() => { if (!document.hidden) lire() }, enAttente ? 10_000 : 60_000)   // 15/12/2026 (latence)
    return () => { vivant = false; clearInterval(t) }
  }, [token, session, id, enAttente])
  useEffect(() => { void charger() }, [charger])
  async function renvoyer() {
    setRenvoi({ busy: true })
    try {
      const r = await appel<{ canal: string }>({ action: 'renvoyer', token, session, id })
      setRenvoi({ ok: r.canal === 'email+sms' ? 'Lien renvoyé par SMS et e-mail ✓' : `Lien renvoyé par ${r.canal === 'email' ? 'e-mail' : 'SMS'} seulement` })
      void charger()
    } catch (e) { setRenvoi({ err: (e as Error).message }) }
  }
  const d = f?.dossier
  const zone = zoneDossier(d ?? {}), NOM_PHOTO = nomPhoto(zone), NOM_PIECE = nomPiece(zone)
  const ligne = (k: string, v: React.ReactNode) => v ? <div className="saisie-ligne"><span className="muted">{k}</span><span>{v}</span></div> : null
  async function copier() {
    if (!f?.lien) return
    try { await navigator.clipboard.writeText(f.lien) } catch { const a = document.createElement('textarea'); a.value = f.lien; document.body.appendChild(a); a.select(); document.execCommand('copy'); a.remove() }
    setCopie(true); window.setTimeout(() => setCopie(false), 2000)
  }
  const [etapeBusy, setEtapeBusy] = useState(''), [etapeErr, setEtapeErr] = useState('')
  async function changerEtape(cle: string) {
    if (!f || cle === (f.etape ?? 'nouveau')) return
    setEtapeBusy(cle); setEtapeErr('')
    try { await appel({ action: 'etape', token, session, id, etape: cle }); setFiche({ ...f, etape: cle }) } catch (e) { setEtapeErr((e as Error).message) }
    setEtapeBusy('')
  }
  // Le bureau ajoute lui-même une pièce que le client n'a pas envoyée
  const [ajout, setAjout] = useState(''), [ajoutMsg, setAjoutMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const fichierRef = useRef<HTMLInputElement>(null), slotAjout = useRef('')
  const choisir = (slot: string) => { slotAjout.current = slot; if (fichierRef.current) { fichierRef.current.accept = slot.startsWith('cl_bris') ? ACCEPT_PIECE.photo : ACCEPT_PIECE.doc; fichierRef.current.click() } }
  async function ajouter(file: File) {
    const slot = slotAjout.current, doc = !slot.startsWith('cl_bris')
    setAjout(slot); setAjoutMsg(null)
    try {
      const corps = await preparerPiece(file, doc)
      const r = await fetch(`${FN_URL}?depot=${slot}&id=${encodeURIComponent(id)}`, { method: 'POST', headers: { 'Content-Type': corps.type, 'x-saisie-jeton': token, 'x-saisie-session': session }, body: corps, cache: 'no-store', referrerPolicy: 'no-referrer' })
      if (!r.ok) throw new Error(((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'Envoi impossible. Réessayez.')
      setAjoutMsg({ ok: true, text: doc ? 'Pièce ajoutée au dossier. Les informations lues dessus arrivent dans une minute.' : 'Photo ajoutée au dossier.' })
    } catch (e) { setAjoutMsg({ ok: false, text: (e as Error).message || 'Envoi impossible. Réessayez.' }) }
    setAjout(''); void charger()
  }
  const piece = (quoi: 'carte_grise' | 'attestation', nom: string) => {
    const p = f?.pieces.find((x) => x.quoi === quoi)
    const slot = quoi === 'carte_grise' ? 'cl_carte_grise' : 'cl_memo_assurance'
    // 02/12/2026 : une carte par pièce — icône, nom, état, actions
    return <div className={`pc2${p ? ' ok' : ' absent'}`}>
      <div className="pc2-tete"><span className="pc2-ic" aria-hidden="true">{quoi === 'carte_grise' ? <IconeCarteGrise /> : <IconeAttestation />}</span>
        <div className="pc2-nom"><b>{nom}</b><span className="pc2-etat">{p ? '✓ Reçue' : 'Pas encore reçue'}</span></div></div>
      {p && <ApercuPiece cle={`${id}:${p.ref}`} alt={nom} onClick={() => voirPiece(token, session, id, p.ref, nom)} charger={() => chargerPiece(token, session, id, p.ref)} />}
      <div className="pc2-actions">
        {p && <button type="button" className="pc2-btn voir" onClick={() => voirPiece(token, session, id, p.ref, nom)}>Voir</button>}
        <button type="button" className="pc2-btn" disabled={!!ajout} onClick={() => choisir(slot)}>{ajout === slot ? 'Envoi…' : p ? 'Remplacer' : '＋ Ajouter'}</button>
      </div>
    </div>
  }
  const photos = f?.pieces.filter((x) => x.quoi === 'photo') ?? []
  // toutes les demandes de l'équipe (30 derniers jours), la plus récente en premier
  const demandesVues = [...(f?.demandes ?? [])].filter((x) => x.slot.startsWith('cl_bris')).sort((a, b) => b.le.localeCompare(a.le))   // seulement les photos redemandées
  // 02/12/2026 : une photo du LIEN (ce que le client a envoyé de lui-même) : la version d'avant toute demande de l'équipe
  const carteLien = (slot: string) => {
    const nom = NOM_PHOTO[slot]!, dem = (f?.demandes ?? []).find((x) => x.slot === slot)
    const versions = photos.filter((x) => x.slot === slot).sort((a, b) => (b.recu ?? '').localeCompare(a.recu ?? ''))
    const p = dem ? versions.filter((x) => (x.recu ?? '') <= dem.le)[0] : versions[0], d = p ? datesPhoto(p) : null
    return <div key={slot} className={`pc2${p ? (d!.vieille ? ' partiel' : ' ok') : ' absent'}`}>
      <div className="pc2-tete"><span className="pc2-ic" aria-hidden="true"><IconePhotos /></span>
        <div className="pc2-nom"><b>{nom}</b><span className="pc2-etat">{p ? `✓ Reçue, prise ${d!.court}${d!.vieille ? ' (ancienne)' : ''}` : 'Pas envoyée dans le lien'}</span></div></div>
      {p ? <ApercuPiece cle={`${id}:${p.ref}`} alt={nom} onClick={() => voirPiece(token, session, id, p.ref, nom, d!.long, d!.vieille)} charger={() => chargerPiece(token, session, id, p.ref)} />
        : <div className="pc2-apercu pc2-apercu-absent"><span className="pc2-apercu-vide">Pas de photo</span></div>}
      {dem && <span className="muted small">↻ Redemandée : voir « Photos demandées au client »</span>}
      <div className="pc2-actions">
        {p && <button type="button" className="pc2-btn voir" onClick={() => voirPiece(token, session, id, p.ref, nom, d!.long, d!.vieille)}>Voir</button>}
        <button type="button" className="pc2-btn" disabled={!!ajout} onClick={() => choisir(slot)}>{ajout === slot ? 'Envoi…' : p ? 'Remplacer' : '＋ Ajouter'}</button>
      </div>
    </div>
  }
  // 26/11/2026 : arrivée depuis une notification → la partie concernée s'allume quelques secondes
  const charge = !!(d && f)
  useEffect(() => {
    if (!charge || !zoneAFocus) return
    const z = zoneAFocus; zoneAFocus = ''
    window.setTimeout(() => {
      const el = document.getElementById(`zone-${z}`); if (!el) return
      el.scrollIntoView({ behavior: 'smooth', block: 'center' })
      el.classList.remove('surbrillance'); void el.offsetWidth; el.classList.add('surbrillance')
      window.setTimeout(() => el.classList.remove('surbrillance'), 4500)
    }, 150)
  }, [charge])
  return (
    <div className="saisie-fiche">
      <div className="card step-card">
        <button type="button" className="btn ghost small saisie-retour" onClick={onRetour}>‹ Retour</button>
        {err && <p className="error" role="alert">{err}</p>}
        {!d && !err && <p className="muted">Chargement…</p>}
        {d && f && <>
          <div className="fiche-titre"><h1>{[d.client_prenom, d.client_nom].filter(Boolean).join(' ') || 'Client'}</h1><div className="fiche-titre-actions">{onAutreVoiture && <button type="button" className="btn secondary autre-voiture" title="Créer un dossier pour une autre plaque, au nom du même client" onClick={() => onAutreVoiture({ prenom: d.client_prenom, nom: d.client_nom, telephone: d.client_telephone, email: d.client_email, adresse: d.client_adresse })}>🚗 Autre voiture</button>}{!d.date_intervention && d.statut !== 'Annulé' && <PriseRdvBouton cle={id} api={cessionSaisie} onAller={() => { const z = document.getElementById('zone-rdv'); z?.scrollIntoView({ behavior: 'smooth', block: 'start' }); z?.classList.add('surbrillance'); window.setTimeout(() => z?.classList.remove('surbrillance'), 3000) }} />}</div></div>
          <AutresVoitures id={id} tel={d.client_telephone} email={d.client_email} onOuvrir={onOuvrir} />
          <p className="muted small" style={{ margin: 0 }}>Dossier {d.numero} · créé le {dateFr(d.created_at)}</p>
          <div style={{ margin: '6px 0 0' }}><EtapeChip etape={f.etape} /></div>
          {/* 15/12/2026 : cession pas signée → prévenu AVANT d'appeler le client, avec la phrase à lui dire */}
          {d.cession_signee === false && !d.date_intervention && <p className="cession-alerte" role="alert">✍️ <b>Cession de créance pas encore signée.</b> Dites au client : <i>« Vous serez recontacté pour signer la cession de créance. »</i> Les créneaux se proposent quand même (bouton « Demander au bureau de la faire signer » dans Rendez-vous).</p>}
          {/* 16/12/2026 : Vérif BDG décidée au CRM, visible par le téléprospecteur */}
          <VerifBdgBandeau valeur={(d as { verif_bdg?: 'ok' | 'assure_attente' | 'attente' | 'refuse' | null }).verif_bdg} />
          {d.alerte_plaque && <p className="alerte-plaque" role="alert">⚠️ <b>Attention, problème sur ce dossier :</b> {d.alerte_plaque} <span className="muted">Rien n’est bloqué : vérifiez l’avis d’impôt et l’attestation.</span></p>}
          <div id="zone-pieces" className="zone">
          <h2>Ses documents</h2>
          <p className="muted small" style={{ margin: '-4px 0 6px' }}>Ce que le client a envoyé dans son lien (ou ajouté par vous). Les photos redemandées sont plus bas.</p>
          <div className="saisie-pieces">
            {piece('carte_grise', 'Avis d’impôt')}
            {piece('attestation', 'Taxe foncière')}
          </div>
          <h3 className="pc2-sous-titre">Photos du bris de glace</h3>
          <div className="saisie-pieces saisie-photos3">
            {['cl_bris_2', 'cl_bris_1', 'cl_bris_3'].map((slot) => carteLien(slot))}
          </div>
          <input ref={fichierRef} type="file" hidden onChange={(e) => { const x = e.target.files?.[0]; e.target.value = ''; if (x) void ajouter(x) }} />
          {ajoutMsg && <p className={ajoutMsg.ok ? 'okmsg' : 'error'} role="status">{ajoutMsg.text}</p>}
          {/* 16/12/2026 (propriétaire) : deux fenêtres bien séparées : « Espace client » (le lien, son suivi, l'envoi) et « Documents » (demander des photos / pièces) */}
          <LienEnDirect f={f} />
          <div className="saisie-modales-btns">
            <button type="button" className="btn saisie-lien-btn" onClick={() => setOuvre('espace')}>🔗 Espace client{f.envoye ? (f.ouvert ? ' · 👀 ouvert' : ' · envoyé') : ' · pas encore envoyé'}</button>
            <button type="button" className="btn saisie-lien-btn" onClick={() => setOuvre('docs')}>📷 Documents · demander des photos</button>
          </div>
          {ouvre === 'espace' && <div className="ld-rp-fond" role="presentation" onClick={() => setOuvre(null)}>
            <div className="ld-rp lien-modal" role="dialog" aria-modal="true" aria-label="🔗 Espace client" onClick={(e) => e.stopPropagation()}>
              <h3 className="lien-modal-t">🔗 Espace client</h3>
          {/* 02/12/2026 : le suivi du lien, en clair (avant : « Lien envoyé le … (email) ») */}
          <div className="lien-suivi">
            <b>Espace client du client</b>
            <div className="lien-suivi-etapes">
              <span className={f.envoye ? 'fait' : ''}>{f.envoye ? `📨 Lien envoyé au client le ${dateFr(f.envoye)}${f.canal ? ` ${f.canal === 'email+sms' ? 'par SMS et e-mail' : f.canal === 'email' ? 'par e-mail' : f.canal === 'sms' ? 'par SMS' : `(${f.canal})`}` : ''}` : '📨 Lien pas encore envoyé au client'}</span>
              <span className={f.ouvert ? 'fait' : ''}>{f.ouvert ? `👀 Le client a ouvert son lien (dernière fois le ${dateFr(f.ouvert)})` : f.envoye ? '👀 Le client n’a pas encore ouvert son lien' : ''}</span>
            </div>
          </div>
          {f.lien && <div className="saisie-lien"><input readOnly value={f.lien} aria-label="Lien de l’espace client" onFocus={(e) => e.target.select()} /><button type="button" className="btn" onClick={() => void copier()}>{copie ? 'Copié ✓' : 'Copier'}</button></div>}
          <button type="button" className="btn saisie-renvoyer" disabled={renvoi.busy} onClick={() => void renvoyer()}>📨 {renvoi.busy ? 'Envoi…' : f.envoye ? 'Renvoyer le lien (SMS + e-mail)' : 'Envoyer le lien (SMS + e-mail)'}</button>
          {renvoi.ok && <p className="muted small" role="status" style={{ margin: 0 }}>{renvoi.ok}</p>}
          {renvoi.err && <p className="error" role="alert">{renvoi.err}</p>}
              <div className="row-actions"><button type="button" className="btn ghost" onClick={() => setOuvre(null)}>Fermer</button></div>
            </div>
          </div>}
          {ouvre === 'docs' && <div className="ld-rp-fond" role="presentation" onClick={() => setOuvre(null)}>
            <div className="ld-rp lien-modal" role="dialog" aria-modal="true" aria-label="📷 Documents à demander au client" onClick={(e) => e.stopPropagation()}>
              <h3 className="lien-modal-t">📷 Documents à demander au client</h3>
          <DemanderPhotos zone={zone} envoyer={async (slots, note) => { const c = (await appel<{ canal: string }>({ action: 'photos_client', token, session, id, slots, note })).canal; void appel<{ pieces: PieceFiche[]; demandes: DemandeFiche[] }>({ action: 'pieces', token, session, id }).then((r) => setFiche({ ...f, pieces: r.pieces, demandes: r.demandes })).catch(() => undefined); return c }} />
              <div className="row-actions"><button type="button" className="btn ghost" onClick={() => setOuvre(null)}>Fermer</button></div>
            </div>
          </div>}
          </div>
          {demandesVues.length > 0 && <div id="zone-photos" className="zone">
          <h2>Photos demandées au client</h2>
          <p className="muted small" style={{ margin: '-4px 0 6px' }}>Les nouvelles photos que vous avez redemandées par e-mail et SMS. Mises à jour en direct dès que le client les envoie.</p>
          <div className="saisie-pieces">{demandesVues.map((dm) => {
            const nom = NOM_PIECE[dm.slot] ?? dm.slot
            const toutes = f.pieces.filter((x) => x.slot === dm.slot).sort((a, b) => (b.recu ?? '').localeCompare(a.recu ?? ''))
            const apres = toutes.filter((x) => (x.recu ?? '') > dm.le), avant = toutes.filter((x) => (x.recu ?? '') <= dm.le)
            const p = apres[0], d = p ? datesPhoto(p) : null
            const quandDem = `${new Date(dm.le).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })} à ${new Date(dm.le).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', ' h ')}`
            const note = dm.message && dm.message !== 'Demandé par notre équipe' ? dm.message.replace(/^Demandé par notre équipe : /, '') : ''
            return <div key={dm.slot} className={`pc2 dem${p ? ' ok' : ' attente'}`}>
              <div className="pc2-tete"><span className="pc2-ic" aria-hidden="true">{dm.slot === 'cl_carte_grise' ? <IconeCarteGrise /> : dm.slot === 'cl_memo_assurance' ? <IconeAttestation /> : <IconePhotos />}</span>
                <div className="pc2-nom"><b>{nom}</b><span className="pc2-etat">{p ? `✓ Renvoyée, prise ${d!.court}` : '⏳ En attente du client'}</span></div></div>
              {p ? <ApercuPiece cle={`${id}:${p.ref}`} alt={nom} onClick={() => voirPiece(token, session, id, p.ref, `${nom} (nouvelle)`, d!.long, d!.vieille)} charger={() => chargerPiece(token, session, id, p.ref)} />
                : <div className="dem-attente"><span className="dem-point" aria-hidden="true" />Demandée le {quandDem}{note ? ` · ${note}` : ''}<small>La photo apparaîtra ici dès que le client l’enverra.</small></div>}
              {p && <span className="muted small">Demandée le {quandDem}{note ? ` · ${note}` : ''}</span>}
              {(apres.length > 1 || avant.length > 0) && <div className="dem-histo">
                <span className="muted small">Toutes les versions :</span>
                <div className="pc2-photos-liste">
                  {apres.slice(1).map((v) => { const dv = datesPhoto(v); return <button key={v.ref} type="button" className="pc2-photo ok" onClick={() => voirPiece(token, session, id, v.ref, `${nom} (nouvelle)`, dv.long, dv.vieille)}><span>✓</span>Nouvelle<small>{dv.court}</small></button> })}
                  {avant.map((v) => { const dv = datesPhoto(v); return <button key={v.ref} type="button" className="pc2-photo ok ancienne" onClick={() => voirPiece(token, session, id, v.ref, `${nom} (avant la demande)`, dv.long, dv.vieille)}><span>↺</span>Avant la demande<small>{dv.court}</small></button> })}
                </div></div>}
            </div>
          })}</div>
          </div>}
          <div id="zone-rdv-bloc" className="zone">
          {/* 15/12/2026 (propriétaire) : le calibrage (oui / non) se renseigne dans le CRM, pas dans la saisie (elle ne peut pas le savoir) */}
          {/* 10/12/2026 : la saisie propose le rendez-vous (souhaits de la cliente → calibreur → technicien) ; la saisie confirme (le CRM peut aussi) */}
          <div id="zone-rdv" className="zone"><RdvSaisie token={token} session={session} id={id} dossier={d as { id: string; calibrage_reponse?: string | null; date_intervention?: string | null; rdv_moteur_at?: string | null }} /></div>
          {ligne('Véhicule', [d.marque, d.modele, d.plaque].filter(Boolean).join(' '))}
          {ligne('Assureur', d.assureur)}
          {ligne('Rendez-vous', d.date_intervention ? `${dateFr(d.date_intervention)}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5)}` : ''}` : null)}
          </div>
        </>}
      </div>
      {d && f && <div className="saisie-cote">
        {/* 16/12/2026 (propriétaire) : la messagerie tout en haut, juste au-dessus du client */}
        <div id="zone-messages" className="zone"><Messagerie token={token} session={session} id={id} /></div>
        {/* 16/12/2026 (propriétaire) : « Rappeler le client » juste sous la messagerie */}
        <div id="zone-rappel" className="card step-card zone">
          <h2>Rappeler le client</h2>
          <RappelRapide rappels={f.rappels ?? []} email={d.client_email}
            onProgrammer={async (iso, prevenir) => { const r = await appel<{ email: boolean; sansEmail: boolean; silencieux?: boolean; rappels: RappelLigne[] }>({ action: 'rappel', token, session, id, quand: iso, prevenir }); setFiche({ ...f, rappels: r.rappels }); return r }}
            onAnnuler={async (rid) => { const r = await appel<{ rappels: RappelLigne[] }>({ action: 'rappel_annuler', token, session, id, rappel: rid }); setFiche({ ...f, rappels: r.rappels }) }} />
        </div>
        {/* 15/12/2026 (propriétaire) : sur ordinateur, le client puis le véhicule dans la colonne de droite */}
        <div className="card step-card saisie-infos">
            <div id="zone-client" className="zone">
            <h2>Le client</h2>
            {ligne('Téléphone', telFr(d.client_telephone))}
            {/* Appel par Ringover : le lien tel: s'ouvre dans Ringover quand Ringover est l'app d'appel par défaut (iPhone : Réglages › Apps › Apps par défaut › Appels) */}
            {e164(d.client_telephone) && <a className="btn primary saisie-appel" href={`tel:+${e164(d.client_telephone)}`} onClick={(e) => { if (appelerRingover(d.client_telephone, lancerAppel)) e.preventDefault() }}>📞 Appeler</a>}
            {ligne('E-mail', d.client_email)}
            {ligne('Adresse (avis d’impôt)', d.client_adresse)}
            {/* 15/12/2026 (propriétaire) : l'adresse d'intervention se saisit à la main, jamais copiée de l’avis d’impôt */}
            <AdresseRdv token={token} session={session} id={id} valeur={d.rdv_adresse ?? null} onFait={() => void charger()} />
            </div>
        </div>
        <div className="card step-card saisie-infos">
            <div id="zone-vehicule" className="zone">
            <h2>Véhicule, assurance et intervention</h2>
            {ligne('Plaque', d.plaque ? <Plate value={d.plaque} /> : <span className="muted">Pas encore renseignée</span>)}
            {ligne('VIN', d.vin ? <b className="tech-vin">{d.vin}</b> : <span className="muted">Pas encore disponible</span>)}
            {ligne('Véhicule', [d.marque, d.modele, d.annee].filter(Boolean).join(' ') || null)}
            {ligne('Assureur', d.assureur)}
            {ligne('N° de contrat', d.n_contrat)}
            {ligne('N° de sinistre', d.n_sinistre)}
            {ligne('Franchise', d.franchise != null ? `${Number(d.franchise).toLocaleString('fr-FR')} €` : null)}
            {ligne('Dossier Réseau Glace', d.rg_dossier ? `n° ${d.rg_dossier}` : null)}
            {ligne('Statut', d.statut)}
            {ligne('Technicien', f.technicien ? `${f.technicien.nom}${f.technicien.telephone ? ` · ${telFr(f.technicien.telephone)}` : ''}` : d.tech_contact_id ? 'Affecté' : <span className="muted">Pas encore affecté</span>)}
            {ligne('Calibrage caméra', d.calibrage_reponse === 'oui' ? 'Oui' : d.calibrage_reponse === 'non' ? 'Non' : null)}
            {d.pose_suspendue_at && ligne('Pose suspendue', `${d.pose_suspendue_raison === 'rupture_piece' ? 'Pièce en rupture' : d.pose_suspendue_raison === 'client_absent' ? 'Client absent' : d.pose_suspendue_raison === 'client_refuse' ? 'Le client refuse' : d.pose_suspendue_raison === 'meteo' ? 'Météo' : 'Autre'}${d.pose_suspendue_note ? ` : ${d.pose_suspendue_note}` : ''}`)}
            {ligne('Client acquis', d.acquis_at ? `oui, posé le ${dateFr(d.acquis_at)}` : null)}
            {ligne('Facturation technicien', d.tech_facturation_at ? `appel à facturation envoyé le ${dateFr(d.tech_facturation_at)}` : null)}
            {d.tech_contact_id && !d.tech_facturation_at && d.statut !== 'Annulé' && (d.statut === 'Posé' || f.etape === 'intervention_terminee' || f.etape === 'attente_facturation' || f.etape === 'termine_paye') &&
              <FacturerSaisie envoyer={async () => { const r = await appel<{ push?: number; email?: boolean }>({ action: 'facturer', token, session, id }); setFiche({ ...f, dossier: { ...d, tech_facturation_at: new Date().toISOString() } }); return r }} />}
            {ligne('Relances sans réponse (NRP)', d.nrp ? String(d.nrp) : null)}
            </div>
        </div>
        {/* 15/12/2026 (propriétaire) : le sinistre puis l'étape, juste sous « Véhicule, assurance et intervention » */}
        <div id="zone-sinistre" className="card step-card zone">
        <h2>Le sinistre</h2>
        {!d.lieu_sinistre?.trim() && <p className="saisie-obligatoire" role="alert">⚠️ À compléter absolument : le lieu du sinistre (où cela s’est passé).</p>}
        {ligne('Date du sinistre', dateFr(d.date_sinistre) || <span className="muted">Pas encore renseigné</span>)}
        {ligne('Déjà déclaré à l’assurance ?', reponseDeclaration(d.date_declaration, d.created_at) ?? <span className="muted">Pas encore renseigné</span>)}
        <LieuFiche lieu={d.lieu_sinistre ?? null} enregistrer={async (l, insee) => { await appel({ action: 'lieu', token, session, id, lieu: l, lieu_insee: insee }); setFiche({ ...f, dossier: { ...d, lieu_sinistre: l } }) }} />
        {ligne('Éléments endommagés', d.elements_endommages?.length ? d.elements_endommages.join(' · ') : <span className="muted">Pas encore renseigné</span>)}
        <Circonstances obligatoire texte={d.contexte_sinistre} enregistrer={async (t) => { await appel({ action: 'circonstances', token, session, id, texte: t }); setFiche({ ...f, dossier: { ...d, contexte_sinistre: t || null } }) }} />
        <AvisExpert token={token} session={session} texte={d.contexte_sinistre ?? ''} lieu={d.lieu_sinistre} elements={d.elements_endommages} />
        </div>
        <div id="zone-etape" className="card step-card saisie-etapes zone">
          <h2>Où en est le dossier</h2>
          <p className="muted small" style={{ margin: '-4px 0 8px' }}>Choisissez l’étape où il en est. Le bureau la voit dans le CRM.</p>
          <select className="saisie-etape-choix" value={f.etape ?? 'nouveau'} disabled={!!etapeBusy} aria-label="Étape du dossier" onChange={(e) => void changerEtape(e.target.value)}>
            {ETAPES_BUREAU.map((e, i) => <option key={e.cle} value={e.cle}>{i + 1}. {e.nom}</option>)}
          </select>
          <p className="muted small" style={{ margin: '6px 0 0' }}>{etapeBusy ? 'Enregistrement…' : ETAPES_BUREAU.find((e) => e.cle === (f.etape ?? 'nouveau'))?.aide}</p>
          {etapeErr && <p className="error" role="alert">{etapeErr}</p>}
        </div>
        {/* 15/12/2026 (propriétaire) : la question Réseau Glace, à droite sous « Véhicule, assurance et intervention » */}
        <EnvoiRG token={token} session={session} id={id} f={f} busy={!!etapeBusy} onEnvoye={() => void changerEtape('chez_rg')} />
        <div id="zone-cadeau" className="card step-card zone">
          <h2>Cadeau du client</h2>
          <p className="muted small" style={{ margin: '-4px 0 8px' }}>Une fois l’accord de l’assurance reçu et les documents signés : choisissez le cadeau convenu avec le client.</p>
          <CadeauChoix actuel={d.cadeau_id ?? null} annonceAt={d.cadeau_annonce_at} suggestion={!!d.acquis_at || (!!d.date_intervention && d.date_intervention.slice(0, 10) < new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date()))}
            onChoisir={async (c, fait) => { const r = await appel<{ sms?: boolean; email?: boolean }>({ action: 'cadeau', token, session, id, cadeau: c, fait }); setFiche({ ...f, dossier: { ...d, cadeau_id: c, cadeau_annonce_at: c && (r.sms || r.email) ? new Date().toISOString() : d.cadeau_annonce_at } }); return r }}
            suivi={d.cadeau_id && d.cadeau_annonce_at ? { le: d.cadeau_remis_at ?? null, par: d.cadeau_remis_par,
              onRegle: async (fait) => { const r = await appel<{ le: string | null }>({ action: 'cadeau_regle', token, session, id, fait }); setFiche({ ...f, dossier: { ...d, cadeau_remis_at: r.le, cadeau_remis_par: fait ? 'Saisie' : null } }) },
              deposerFacture: (fi) => deposerDocSaisie(token, session, id, 'cadeau', fi) } : undefined} />
          <MerciSaisie aEnvoyer={!!d.merci_a_envoyer && !d.merci_envoye_at} envoyeLe={d.merci_envoye_at ?? null}
            envoyer={async () => { const r = await appel<{ merci?: { sms?: boolean; email?: boolean } | null }>({ action: 'merci', token, session, id }); setFiche({ ...f, dossier: { ...d, merci_a_envoyer: false, merci_envoye_at: new Date().toISOString() } }); return r.merci ?? null }} />
        </div>
        {f.etape === 'attente_facturation' && <div id="zone-avis" className="card step-card zone">
          <h2>⭐ Avis Google</h2>
          <p className="muted small" style={{ margin: '-4px 0 8px' }}>Pendant l’appel : « Je vous envoie tout de suite un e-mail pour laisser un avis ». E-mail seulement, pas de SMS.</p>
          <AvisGoogle envoyer={async () => (await appel<{ le: string }>({ action: 'avis', token, session, id })).le} email={d.client_email} />
        </div>}
      </div>}
    </div>
  )
}

/** Messagerie du dossier avec Eco Habitat (comme WhatsApp) : le bureau lit et répond dans le CRM, onglet Messages. Temps réel. */
/** 16/12/2026 : coches WhatsApp : 🕓 en cours, ✓ envoyé, ✓✓ reçu par le bureau, ✓✓ bleu vu */
/** 16/12/2026 (propriétaire) : le client est-il sur son lien en ce moment, et à quelle étape ? (le lien se relit toutes les 15 s) */
const NOM_ETAPE_LIEN: Record<string, string> = { date: 'Date du sinistre', carte_grise: 'Avis d’impôt', assurance: 'Taxe foncière', photo_gros_plan: 'Photo gros plan de l’impact',
  photo_interieur: 'Photo du compteur (kilométrage)', photo_plan_large: 'Photo plan large', adresse: 'Adresse', recap: 'Récapitulatif (avant d’envoyer)', done: 'Terminé : dossier envoyé' }
function LienEnDirect({ f }: { f: Fiche }) {
  const [, tic] = useState(0)
  useEffect(() => { const t = window.setInterval(() => tic((x) => x + 1), 15_000); return () => window.clearInterval(t) }, [])
  const s = f.lien_suivi, vu = f.ouvert ? new Date(f.ouvert).getTime() : 0
  if (!f.ouvert && !s?.premier) return null
  const direct = vu && Date.now() - vu < 60_000
  const etape = s?.etape ? NOM_ETAPE_LIEN[s.etape] ?? s.etape : null
  return (
    <div className={`lien-direct${direct ? ' on' : ''}`} role="status">
      {direct ? <b><span className="lien-direct-pt" /> Le client est sur son lien en ce moment</b> : <b>🔗 Lien du client</b>}
      {etape && <span>{direct ? 'Étape en cours' : 'Dernière étape vue'} : <b>{etape}</b>{!direct && s?.etape_at ? ` (${heureFr(s.etape_at)})` : ''}</span>}
      <small className="muted">{s?.premier ? `1re ouverture le ${heureFr(s.premier)}` : ''}{!direct && f.ouvert ? `${s?.premier ? ' · ' : ''}dernière visite le ${heureFr(f.ouvert)}` : ''}</small>
    </div>
  )
}
function Coches({ m, vu }: { m: Msg; vu: string | null }) {
  if (m.id < 0) return <span className="wa-coche attente" aria-label="Envoi en cours"> 🕓</span>
  if (vu && vu >= m.le) return <span className="wa-coche vu" aria-label="Vu"> ✓✓</span>
  if (m.recu) return <span className="wa-coche recu" aria-label="Reçu"> ✓✓</span>
  return <span className="wa-coche" aria-label="Envoyé"> ✓</span>
}
function Messagerie({ token, session, id, plein }: { token: string; session: string; id: string; plein?: boolean }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(() => garde<Msg[]>(`msgs:${id}`))
  const [txt, setTxt] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const fil = useRef<HTMLDivElement>(null)
  // 10/12/2026 (SQL 155, demande du propriétaire) : gros boutons « À qui ? » toujours visibles (Équipe / Technicien / Calibreur / Les deux),
  // et « ⏰ Programmer » : le message part au jour et à l'heure choisis (ex. rappel au technicien la veille), annulable avant l'envoi
  const [presents, setPresents] = useState<Present[]>([]), [choixPour, setPour] = useState<Pour>('equipe')
  const pour: Pour = 'equipe'; void choixPour; void setPour; void pourValide   // 16/12/2026 : toujours le bureau
  const [prog, setProg] = useState<Programme | null>(null), [rdv, setRdv] = useState<string | null>(null)
  // 16/12/2026 (propriétaire) : vraie messagerie : ✓ envoyé, ✓✓ reçu, ✓✓ bleu vu, « Le bureau écrit… »
  const [vuJusqua, setVuJusqua] = useState<string | null>(null), [ilEcrit, setIlEcrit] = useState(false)
  const ecrit = useRef<ReturnType<typeof canalEcrit> | null>(null)
  useEffect(() => {
    let t = 0
    const c = canalEcrit(clientSaisie, id, 'saisie', () => { setIlEcrit(true); window.clearTimeout(t); t = window.setTimeout(() => setIlEcrit(false), 4000) })
    ecrit.current = c
    return () => { c.fermer(); window.clearTimeout(t) }
  }, [id])
  // 11/12/2026 : pas deux lectures en même temps ni à moins de 2 s (retour dans l'app = message temps réel « * » + minuteur)
  const enVol = useRef(false), luA = useRef(0)
  const lire = useCallback((force = false) => {
    if (!force && (enVol.current || Date.now() - luA.current < 2000)) return Promise.resolve()
    enVol.current = true; luA.current = Date.now()
    return appel<{ messages: Msg[]; presents?: Present[]; rdv?: string | null; vu_jusqua?: string | null }>({ action: 'messages', token, session, id }).then((r) => { memo.set(`msgs:${id}`, r.messages); setMsgs(r.messages); setPresents(r.presents ?? []); setRdv(r.rdv ?? null); setVuJusqua(r.vu_jusqua ?? null); if (r.messages.length) setIlEcrit(false) }).catch(() => setMsgs((m) => m ?? [])).finally(() => { enVol.current = false; luA.current = Date.now() })
  }, [token, session, id])
  useEffect(() => {
    void lire()
    // temps réel : relu dès qu'un message arrive (WebSocket) ; relecture de secours toutes les 60 s
    const ev = (e: Event) => { const d = (e as CustomEvent<string>).detail; if (d === id) void lire(true); else if (d === '*') void lire() }
    window.addEventListener('saisie-message', ev)
    const t = window.setInterval(() => { if (!document.hidden) void lire() }, 10_000)
    return () => { window.removeEventListener('saisie-message', ev); window.clearInterval(t) }
  }, [lire, id])
  useEffect(() => { const el = fil.current; if (el) el.scrollTop = el.scrollHeight; if (msgs) marquerLu(id) }, [msgs?.length, id])
  function envoyer() { if (txt.trim()) void envoyerA(pour) }
  async function envoyerA(pour: Pour) {
    const texte = txt.trim(); if (!texte) return
    // le message s'affiche tout de suite ; s'il n'est pas parti, il est retiré et le texte revient dans la zone de saisie
    const provisoire: Msg = { id: -Date.now(), moi: true, qui: prog ? 'Programmation…' : 'Envoi…', texte, le: new Date().toISOString(), pour }
    const p = prog
    setBusy(true); setErr(''); setTxt(''); setMsgs((m) => [...(m ?? []), provisoire])
    try { await appel({ action: 'ecrire', token, session, id, texte, pour, ...(p ? { envoyer_jour: p.jour, envoyer_heure: p.heure } : {}) }); setProg(null); await lire(true) }
    catch (e) { setMsgs((m) => (m ?? []).filter((x) => x.id !== provisoire.id)); setTxt(texte); setErr((e as Error).message) }
    setBusy(false)
  }
  async function annuler(message: number) {
    setErr('')
    try { await appel({ action: 'annuler_message', token, session, id, message }) } catch (e) { setErr((e as Error).message) }
    await lire(true)
  }
  return (
    <div className={plein ? 'wa-conv' : 'card step-card saisie-chat wa2'}>
      {/* 16/12/2026 (propriétaire : « catastrophique ») : en-tête façon WhatsApp (avatar, nom, « écrit… »), fil haut, barre d'écriture compacte */}
      {!plein && <div className="wa2-tete"><span className="wa2-av">EP</span><div><b>Bureau Eco Habitat</b><small>{ilEcrit ? 'écrit…' : 'Vos messages vont au bureau (CRM) seulement'}</small></div></div>}
      <div className="saisie-chat-fil" ref={fil}>
        {msgs === null ? <p className="muted small">Chargement…</p> : msgs.length === 0 ? <p className="muted small">Aucun message. Écrivez ici : l’équipe le lit dans le dossier et vous répond. Le client ne le voit pas.</p>
          : msgs.map((m) => <div key={m.id} className={`msg${m.moi ? ' moi' : ''}${m.appel ? ' appel-msg' : ''}${etatMessage(m) === 'programme' ? ' programme' : etatMessage(m) === 'annule' ? ' annule' : ''}`}>{!m.moi && <div className="msg-qui">{m.qui}</div>}<div className="msg-txt">{m.texte}<span className="wa-heure">{heureFr(m.le).slice(-5)}{m.moi && <Coches m={m} vu={vuJusqua} />}</span></div>{etiquettePour(m.pour) && <span className="msg-pour">{etiquettePour(m.pour)}</span>}<EtatProgramme m={m} onAnnuler={m.id > 0 ? () => void annuler(m.id) : undefined} />{m.audio && <Lecteur src={m.audio} label={m.vocal ? 'Message vocal' : 'Enregistrement de l’appel'} />}</div>)}
      </div>
      {ilEcrit && <p className="wa-ecrit" role="status"><span className="wa-points"><i /><i /><i /></span> Le bureau écrit…</p>}
      {/* 16/12/2026 : la saisie ne parle qu'au bureau (CRM) ; « Programmer » n'apparaît qu'en touchant ⏰ */}
      {prog && <div className="wa2-prog"><Programmer valeur={prog} onChange={setProg} dateIntervention={rdv} /></div>}
      <div className="msgs-saisie wa2-barre">
        <button type="button" className={`wa2-ico${prog ? ' actif' : ''}`} title="Programmer l’envoi" aria-label="Programmer l’envoi" onClick={() => setProg(prog ? null : { jour: new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(new Date(Date.now() + 86_400_000)), heure: '09:00' })}>⏰</button>
        <textarea rows={1} maxLength={2000} value={txt} placeholder="Écrire un message…" aria-label="Message" onChange={(e) => { setTxt(e.target.value); ecrit.current?.signaler() }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(min-width: 900px)').matches) { e.preventDefault(); void envoyer() } }} />
        <button type="button" className="wa2-env" disabled={busy || !txt.trim()} aria-label={prog ? 'Programmer' : 'Envoyer'} onClick={() => void envoyer()}>{busy ? '…' : prog ? '⏰' : '➤'}</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  )
}

// ===== 12/12/2026 : messagerie « comme WhatsApp » (demande du propriétaire) =====
// Onglet Messages : une ligne par dossier, la plus récente en haut, pastille verte des non-lus. Un appui ouvre la conversation en plein écran.
// Les non-lus sont comptés sur CE téléphone (heure de dernière lecture par dossier, gardée dans le téléphone).
interface Conversation { id: string; nom: string; plaque: string | null; numero: string | null; dernier: { texte: string; qui: string; moi: boolean; le: string }; recus: string[] }
const CLE_LU = 'saisie-lu'
const lus = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(CLE_LU) ?? '{}') as Record<string, string> } catch { return {} } }
function marquerLu(id: string) {
  try { const l = lus(); l[id] = new Date().toISOString(); localStorage.setItem(CLE_LU, JSON.stringify(l)) } catch { /* navigation privée */ }
  window.dispatchEvent(new Event('saisie-lu'))
}
const nonLus = (c: Conversation, l = lus()) => { const t = l[c.id]; return c.recus.filter((r) => !t || r > t).length }
let convCache: Conversation[] | null = null, convEnVol = false, convLuesA = 0
const abonnesConv = new Set<(c: Conversation[]) => void>()
function lireConversations(token: string, session: string, force = false) {
  if (!session || convEnVol || (!force && Date.now() - convLuesA < 2000)) return
  convEnVol = true; convLuesA = Date.now()
  void appel<{ conversations: Conversation[] }>({ action: 'conversations', token, session }).then((r) => { convCache = r.conversations; abonnesConv.forEach((f) => f(r.conversations)) })
    .catch(() => undefined).finally(() => { convEnVol = false; convLuesA = Date.now() })
}
function useConversations(token: string, session: string): Conversation[] | null {
  const [c, setC] = useState<Conversation[] | null>(convCache)
  const [, setT] = useState(0)
  useEffect(() => {
    abonnesConv.add(setC); lireConversations(token, session, true)
    const ev = () => lireConversations(token, session, true), lu = () => setT((n) => n + 1), vis = () => { if (!document.hidden) ev() }
    const t = window.setInterval(() => { if (!document.hidden) lireConversations(token, session) }, 30_000)
    window.addEventListener('saisie-message', ev); window.addEventListener('saisie-lu', lu); document.addEventListener('visibilitychange', vis)
    return () => { abonnesConv.delete(setC); window.clearInterval(t); window.removeEventListener('saisie-message', ev); window.removeEventListener('saisie-lu', lu); document.removeEventListener('visibilitychange', vis) }
  }, [token, session])
  return c
}
function useNonLus(token: string, session: string): number {
  const c = useConversations(token, session)
  const l = lus()
  return (c ?? []).reduce((n, x) => n + (nonLus(x, l) ? 1 : 0), 0)
}
const heureConv = (iso: string) => {
  const d = new Date(iso), j = new Date(), hier = new Date(Date.now() - 86400_000)
  const memeJour = (a: Date, b: Date) => a.toDateString() === b.toDateString()
  return memeJour(d, j) ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : memeJour(d, hier) ? 'Hier' : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' })
}
const initiales = (nom: string) => nom.split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('') || '?'

function Conversations({ token, session, onOuvrir }: { token: string; session: string; onOuvrir: (id: string) => void }) {
  const c = useConversations(token, session)
  const [q, setQ] = useState('')
  const l = lus()
  const n = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const vues = (c ?? []).filter((x) => !q.trim() || n(`${x.nom} ${x.plaque ?? ''} ${x.numero ?? ''}`).includes(n(q.trim())))
  return (
    <div className="wa-liste">
      <h1 className="wa-titre">Messages</h1>
      <input className="wa-cherche" type="search" placeholder="Rechercher un client, une plaque…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher une conversation" />
      {c === null ? <p className="muted small">Chargement…</p> : vues.length === 0 ? <p className="muted small">Aucune conversation.</p>
        : <ul role="list">{vues.map((x) => { const k = nonLus(x, l); return (
          <li key={x.id}><button type="button" className={`wa-ligne${k ? ' non-lu' : ''}`} onClick={() => onOuvrir(x.id)}>
            <span className="wa-avatar" aria-hidden="true">{initiales(x.nom)}</span>
            <span className="wa-centre"><span className="wa-nom">{x.nom}{x.plaque && <small> · {x.plaque}</small>}</span>
              <span className="wa-apercu">{x.dernier.moi ? 'Moi : ' : `${x.dernier.qui} : `}{x.dernier.texte}</span></span>
            <span className="wa-droite"><span className="wa-heure">{heureConv(x.dernier.le)}</span>{k > 0 && <b className="wa-badge">{k}</b>}</span>
          </button></li>) })}</ul>}
    </div>
  )
}

function Chat({ token, session, id, onRetour, onFiche }: { token: string; session: string; id: string; onRetour: () => void; onFiche: () => void }) {
  const c = useConversations(token, session)
  const conv = c?.find((x) => x.id === id)
  const liste = garde<Ligne[]>('liste')?.find((x) => x.id === id)
  const nom = conv?.nom ?? ([liste?.client_prenom, liste?.client_nom].filter(Boolean).join(' ') || 'Conversation')
  useEffect(() => { marquerLu(id) }, [id])
  return (
    <div className="wa-chat">
      <div className="wa-entete">
        <button type="button" className="wa-retour" onClick={onRetour} aria-label="Retour aux conversations"><ArrowLeft aria-hidden="true" /></button>
        <span className="wa-avatar petit" aria-hidden="true">{initiales(nom)}</span>
        <button type="button" className="wa-qui" onClick={onFiche}><b>{nom}</b><small>{conv?.plaque ?? liste?.numero ?? ''} · voir le dossier</small></button>
      </div>
      <SuiviDossier token={token} session={session} id={id} onFiche={onFiche} />
      <Messagerie token={token} session={session} id={id} plein />
    </div>
  )
}

/** 15/12/2026 (demande du propriétaire) : dans Messages, voir aussi OÙ EN EST le dossier, autrement que la fiche : les étapes
 *  importantes en une bande (✓ fait, ⏳ à faire, ⚠️ problème), repliable. Relu à l'ouverture de la conversation. */
function SuiviDossier({ token, session, id, onFiche }: { token: string; session: string; id: string; onFiche: () => void }) {
  const [f, setF] = useState<Fiche | null>(() => garde<Fiche>(`fiche:${id}`))   // 15/12/2026 (latence) : même mémoire que la fiche
  const [ouvert, setOuvert] = useState(() => { try { return localStorage.getItem('saisie-suivi-ouvert') !== 'non' } catch { return true } })
  useEffect(() => { let vivant = true; setF(garde<Fiche>(`fiche:${id}`)); void appel<Fiche>({ action: 'fiche', token, session, id }).then((r) => { memo.set(`fiche:${id}`, r); if (vivant) setF(r) }, () => undefined); return () => { vivant = false } }, [token, session, id])
  if (!f) return null
  const d = f.dossier
  const a = (cle: string) => (d as unknown as Record<string, unknown>)[cle]
  const cg = f.pieces.some((x) => x.quoi === 'carte_grise'), att = f.pieces.some((x) => x.quoi === 'attestation'), photos = f.pieces.filter((x) => x.quoi === 'photo').length
  const ETAPES: { t: string; e: 'ok' | 'attente' | 'alerte' | 'neutre' }[] = [
    { t: f.envoye ? (f.ouvert ? 'Lien ouvert par le client' : 'Lien envoyé') : 'Lien pas envoyé', e: f.envoye ? 'ok' : 'attente' },
    { t: cg ? 'Avis d’impôt reçue' : 'Avis d’impôt manquante', e: cg ? 'ok' : 'attente' },
    { t: att ? 'Attestation reçue' : 'Attestation manquante', e: att ? 'ok' : 'attente' },
    { t: photos ? `${photos} photo${photos > 1 ? 's' : ''} du bris` : 'Photos manquantes', e: photos >= 3 ? 'ok' : 'attente' },
    ...(d.alerte_plaque ? [{ t: 'Plaque à vérifier', e: 'alerte' as const }] : []),
    { t: d.calibrage_reponse === 'oui' ? 'Calibrage : oui' : d.calibrage_reponse === 'non' ? 'Calibrage : non' : 'Calibrage ?', e: d.calibrage_reponse ? 'ok' : 'attente' },
    { t: d.cession_signee ? 'Cession signée' : d.cession_signee === false ? 'Cession pas signée' : 'Cession ?', e: d.cession_signee ? 'ok' : 'attente' },
    { t: d.rg_dossier ? `Réseau Glace n° ${d.rg_dossier}` : 'Pas encore chez Réseau Glace', e: d.rg_dossier ? 'ok' : 'neutre' },
    { t: d.date_intervention ? `Pose le ${dateFr(d.date_intervention)}${d.heure_intervention ? ` à ${d.heure_intervention.slice(0, 5)}` : ''}` : 'Pose pas encore fixée', e: d.date_intervention ? 'ok' : 'attente' },
    { t: f.technicien ? `Technicien : ${f.technicien.nom}` : d.tech_contact_id ? 'Technicien affecté' : 'Pas de technicien', e: d.tech_contact_id ? 'ok' : 'neutre' },
    ...(d.pose_suspendue_at ? [{ t: 'Pose suspendue', e: 'alerte' as const }] : []),
    { t: d.acquis_at || a('tech_done_at') ? 'Pose faite' : 'Pose à faire', e: d.acquis_at || a('tech_done_at') ? 'ok' : 'neutre' },
    ...(d.cadeau_id ? [{ t: d.cadeau_remis_at ? 'Cadeau réglé / envoyé' : d.cadeau_annonce_at ? 'Cadeau promis, pas encore réglé' : 'Cadeau choisi', e: d.cadeau_remis_at ? 'ok' as const : 'attente' as const }] : []),
    ...(d.tech_facturation_at ? [{ t: 'Facture demandée au technicien', e: 'ok' as const }] : []),
  ]
  const faits = ETAPES.filter((x) => x.e === 'ok').length
  const basculer = () => { const v = !ouvert; setOuvert(v); try { localStorage.setItem('saisie-suivi-ouvert', v ? 'oui' : 'non') } catch { /* stockage indisponible */ } }
  return (
    <div className="wa-suivi">
      <button type="button" className="wa-suivi-tete" onClick={basculer} aria-expanded={ouvert}>
        <span>📋 <b>Où en est le dossier</b> · <EtapeChip etape={f.etape} /></span><span className="muted small">{faits}/{ETAPES.length} {ouvert ? '▲' : '▼'}</span>
      </button>
      {ouvert && <>
        <ul className="wa-suivi-etapes">{ETAPES.map((x, i) => <li key={i} className={x.e}>{x.e === 'ok' ? '✓' : x.e === 'alerte' ? '⚠️' : x.e === 'attente' ? '⏳' : '·'} {x.t}</li>)}</ul>
        <button type="button" className="btn ghost small" onClick={onFiche}>Ouvrir la fiche complète</button>
      </>}
    </div>
  )
}

const REPLI_SAISIE = 'En attendant, gardez l’app ouverte : la cloche affiche les nouveautés.'
const grandEcran = () => typeof window !== 'undefined' && window.matchMedia('(min-width: 900px)').matches

/** Installation sur l'écran d'accueil et notifications des réponses du bureau */
function Notifications({ token, session, vapid, simple }: { token: string; session: string; vapid: string; simple?: boolean }) {
  const [etat, setEtat] = useState<'' | 'ok' | 'busy'>(() => (pushPossible() && Notification.permission === 'granted' ? 'ok' : ''))
  const [err, setErr] = useState('')
  const [test, setTest] = useState('')
  async function tester() {
    setTest('…')
    try {
      const r = await appel<{ telephones: number; push: number; email: boolean; detail: string }>({ action: 'test', token, session })
      setTest(r.push > 0 ? `Envoyée à ${r.push} téléphone${r.push > 1 ? 's' : ''}${r.email ? ' et par e-mail' : ''}. Elle arrive dans quelques secondes (fermez l’app pour bien la voir).` : `Pas envoyée : ${r.detail || 'raison inconnue'}.${r.email ? ' E-mail test envoyé.' : ''}`)
    } catch (e) { setTest((e as Error).message) }
  }
  useEffect(() => {
    // déjà autorisé : l'abonnement est renvoyé au serveur (il peut avoir changé)
    if (etat === 'ok' && vapid) abonnerPush(vapid).then((sub) => appel({ action: 'abonner', token, session, sub })).catch(() => undefined)
  }, [etat, vapid, token, session])
  if (iPhone() && !installee()) return (
    <div className="saisie-astuce"><b>📲 Installer l’app</b><span>{CONSIGNE_IPHONE} Les notifications n’arrivent sur iPhone que dans l’app installée.</span></div>
  )
  if (!pushPossible()) return simple ? null : <p className="muted small">{iPhone() ? 'Notifications impossibles sur cette version d’iOS (16.4 minimum : Réglages → Général → Mise à jour logicielle).' : 'Ce navigateur ne reçoit pas les notifications.'} {REPLI_SAISIE}</p>
  if (!vapid) return null
  if (etat === 'ok' && simple) return null   // ordinateur (ou haut de la liste) : déjà activées, rien à afficher
  if (etat === 'ok') return <>
    <p className="muted small saisie-notif-ok">🔔 Notifications activées sur ce téléphone.</p>
    <button type="button" className="btn saisie-notif" disabled={test === '…'} onClick={() => void tester()}>📣 Envoyer une notification test</button>
    {test && test !== '…' && <p className="muted small" role="status" style={{ margin: 0, textAlign: 'center' }}>{test}</p>}
    <InstallerApp pour="les nouveautés des dossiers" />
  </>
  async function activer() {
    setEtat('busy'); setErr('')
    try { const sub = await abonnerPush(vapid, REPLI_SAISIE); await appel({ action: 'abonner', token, session, sub }); setEtat('ok') } catch (e) { setErr((e as Error).message); setEtat('') }
  }
  if (Notification.permission === 'denied') return <p className="tech-astuce">🔕 Notifications bloquées : Réglages du téléphone → Notifications → EPB Dossiers (ou le navigateur) → Autoriser, puis rouvrez l’app. {REPLI_SAISIE}</p>
  return <>
    <button type="button" className="btn saisie-notif" disabled={etat === 'busy'} onClick={() => void activer()}>🔔 {etat === 'busy' ? 'Activation…' : 'Activer les notifications'}</button>
    {err && <p className="error" role="alert">{err}</p>}
    <InstallerApp pour="les nouveautés des dossiers" />
  </>
}

const ICONE: Record<string, string> = { message: '💬', piece: '📎', declaration: '✅', relance: '⏰', rappel: '📞', photos: '📷', appel: '☎️', etape: '🔄', technicien: '🔧', suivi: '⏰' }
interface Alerte { dossier_id: string; type: string; texte: string; le: string; n: number; client: string }

// Alertes partagées par la cloche et « À faire » (26/11/2026) : quasi temps réel. Relues toutes les 10 s quand l'app est à l'écran,
// tout de suite au retour sur l'app, à l'arrivée d'une notification (message du service worker) et après un message envoyé.
let alertesCache: Alerte[] = garde<Alerte[]>('alertes') ?? []
const abonnesAlertes = new Set<(l: Alerte[]) => void>()
let alertesTimer = 0
interface Notif { id: string; dossier_id: string; type: string; titre: string; corps: string; le: string; lu: boolean; /** 16/12/2026 */ client?: string; numero?: string; plaque?: string | null; vehicule?: string }
let notifsCache: Notif[] = []
let notifsTotal: number | null = null   // 15/12/2026 : vrai nombre de notifications non vues (la liste reçue est limitée)
/** Notifications de la cloche : celles du serveur (identiques au téléphone) ; à défaut (serveur pas encore à jour), construites depuis les alertes */
const versNotifs = (r: { alertes: Alerte[]; notifs?: Notif[] }): Notif[] => r.notifs ?? r.alertes.map((a) => ({ id: `${a.dossier_id}|${a.le}`, dossier_id: a.dossier_id, type: a.type, titre: a.client, corps: a.texte, le: a.le, lu: false }))
let alertesVues: Set<string> | null = null          // alertes déjà connues (null = premier chargement : pas de son)
export const nouveautes = new Map<string, number>()  // clé → moment d'arrivée (surlignée quelques secondes)
const cleAlerte = (a: Alerte) => `${a.dossier_id}|${a.le}`
export const sonActif = () => { try { return localStorage.getItem('saisie-son') !== 'non' } catch { return true } }
/** Son de notification (26/11/2026) : carillon à 3 notes, joué 2 fois, bien audible. Le navigateur exige un premier clic sur la page :
 *  le son est « déverrouillé » au premier clic, puis il peut sonner tout seul. */
let audio: AudioContext | null = null
function contexteAudio(): AudioContext | null {
  try { audio ??= new (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)(); return audio } catch { return null }
}
if (typeof window !== 'undefined') {
  const debloquer = () => { const c = contexteAudio(); if (c?.state === 'suspended') void c.resume(); }
  window.addEventListener('pointerdown', debloquer, { passive: true }); window.addEventListener('keydown', debloquer)
}
function ding() {
  // 15/12/2026 (propriétaire) : un TOUT PETIT son doux à chaque nouvelle notification (deux notes sinusoïdales, très bas volume)
  if (!sonActif()) return
  const ctx = contexteAudio(); if (!ctx) return
  if (ctx.state === 'suspended') void ctx.resume()
  const t0 = ctx.currentTime + 0.05
  for (const [f, d] of [[880, 0], [1174.7, 0.12]] as const) {
    const o = ctx.createOscillator(), g = ctx.createGain()
    o.type = 'sine'; o.frequency.value = f; o.connect(g); g.connect(ctx.destination)
    const t = t0 + d
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.06, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35)
    o.start(t); o.stop(t + 0.4)
  }
}
function nouvellesAlertes(l: Alerte[]) {
  const cles = new Set(l.map(cleAlerte))
  if (alertesVues) {
    const neuves = l.filter((a) => !alertesVues!.has(cleAlerte(a)))
    if (neuves.length) {
      const now = Date.now(); for (const a of neuves) nouveautes.set(cleAlerte(a), now)
      ding(); window.dispatchEvent(new Event('saisie-cloche'))
    }
  }
  alertesVues = cles
  document.title = l.length ? `(${l.length}) Dossiers · Eco Habitat` : 'Dossiers · Eco Habitat'
}
// 11/12/2026 : chaque Cloche / « À faire » montée ajoutait ses propres écouteurs (focus, retour dans l'app, message, service worker) :
// au retour dans l'app, plusieurs lectures identiques partaient en même temps. Une seule lecture à la fois, et pas deux en moins de 2 s.
let alertesEnVol = false, alertesLuesA = 0
function useAlertes(token: string, session: string): [Alerte[], () => void] {
  const [l, setL] = useState<Alerte[]>(alertesCache)
  const lire = useCallback(() => {
    if (alertesEnVol || Date.now() - alertesLuesA < 2000) return
    alertesEnVol = true; alertesLuesA = Date.now()
    void appel<{ alertes: Alerte[]; notifs?: Notif[]; notifs_total?: number | null }>({ action: 'alertes', token, session }).then((r) => {
    notifsCache = versNotifs(r); notifsTotal = r.notifs_total ?? null
    alertesCache = r.alertes; memo.set('alertes', r.alertes); nouvellesAlertes(r.alertes); abonnesAlertes.forEach((f) => f(r.alertes))
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> }
    if (r.alertes.length) void nav.setAppBadge?.(r.alertes.length).catch(() => undefined); else void nav.clearAppBadge?.().catch(() => undefined)
  }).catch(() => undefined).finally(() => { alertesEnVol = false; alertesLuesA = Date.now() }) }, [token, session])
  useEffect(() => {
    abonnesAlertes.add(setL)
    if (abonnesAlertes.size === 1) {
      void lire()
      alertesTimer = window.setInterval(() => { if (!document.hidden) lire() }, APERCU ? 7_000 : 20_000)   // 15/12/2026 (latence) : 10 s → 20 s
    }
    const ev = () => lire(), vis = () => { if (!document.hidden) lire() }
    window.addEventListener('saisie-message', ev); window.addEventListener('focus', ev); document.addEventListener('visibilitychange', vis)
    navigator.serviceWorker?.addEventListener?.('message', ev)
    return () => {
      abonnesAlertes.delete(setL); if (!abonnesAlertes.size) window.clearInterval(alertesTimer)
      window.removeEventListener('saisie-message', ev); window.removeEventListener('focus', ev); document.removeEventListener('visibilitychange', vis)
      navigator.serviceWorker?.removeEventListener?.('message', ev)
    }
  }, [lire])
  return [l, lire]
}

/** Petite cloche en haut à droite : le nombre de choses nouvelles, et la liste au clic */
/** « Résumer le dossier » (26/11/2026) : même résumé IA que le CRM (messages, commentaires Réseau Glace, pièces, technicien…), seulement au clic */
function ResumeBouton({ token, session, id }: { token: string; session: string; id: string }) {
  const [r, setR] = useState<{ resume: string; points: string[] } | null>(null), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function resumer() {
    setBusy(true); setErr('')
    try { setR(await appel<{ resume: string; points: string[] }>({ action: 'resume', token, session, id })) } catch (e) { setErr((e as Error).message) }
    setBusy(false)
  }
  return <>
    <button type="button" className="ia-analyser petit resume-btn" disabled={busy} onClick={() => void resumer()}>{busy ? <span className="ia-spin" /> : '✦'} {busy ? 'Résumé…' : 'Résumer le dossier'}</button>
    {(r || err) && <div className="resume-carte">
      <div className="resume-tete"><b>✦ Résumé des messages</b><button type="button" className="st-x" aria-label="Fermer" onClick={() => { setR(null); setErr('') }}>✕</button></div>
      {err ? <p className="error">{err}</p> : <><p className="ia-resume">{r!.resume}</p>{!!r!.points.length && <ul className="ia-points">{r!.points.map((p, i) => <li key={i}>{p}</li>)}</ul>}</>}
    </div>}
  </>
}

/** Quelle partie de la fiche allumer selon la notification */
let zoneAFocus: string = ongletDeLUrl(location.search)   // 09/12/2026 : notification « ?onglet=messages|pieces » → cette partie de la fiche
const ZONE: Record<string, string> = { rg: 'rg', piece: 'pieces', photos: 'pieces', declaration: 'sinistre', message: 'messages', appel: 'messages', etape: 'etape', technicien: 'etape', relance: 'pieces', rappel: 'rappel', suivi: 'etape' }

function Cloche({ token, session, onOuvrir }: { token: string; session: string; onOuvrir: (id: string) => void }) {
  useAlertes(token, session)
  const l = notifsCache
  const [ouvert, setOuvert] = useState(false), [sonne, setSonne] = useState(false)
  useEffect(() => { const f = () => { setSonne(true); window.setTimeout(() => setSonne(false), 2500) }; window.addEventListener('saisie-cloche', f); return () => window.removeEventListener('saisie-cloche', f) }, [])
  const nonVues = l.filter((x) => !x.lu).length
  const total = notifsTotal != null && nonVues >= l.length ? Math.max(notifsTotal, nonVues) : nonVues
  return (
    <div className="cloche">
      <button type="button" className={`cloche-btn${total ? ' active' : ''}${sonne ? ' sonne' : ''}`} aria-label={`${total} notification${total > 1 ? 's' : ''}`} aria-expanded={ouvert} onClick={() => setOuvert(!ouvert)}>
        <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
        {total > 0 && <span className="cloche-n">{total > 99 ? '99+' : total}</span>}
      </button>
      {ouvert && <>
        <div className="cloche-fond" onClick={() => setOuvert(false)} />
        <div className="cloche-panneau" role="dialog" aria-label="Notifications">
          <div className="cloche-titre"><b>Notifications</b><span className="sb-direct"><i />en direct</span></div>
          {l.length === 0 ? <p className="muted cloche-vide">Aucune notification 👍</p> : <ul className="notifs">
            {l.map((x) => (
              <li key={x.id}><button type="button" className={`notif${x.lu ? ' lu' : ''}${Date.now() - (nouveautes.get(`${x.dossier_id}|${x.le}`) ?? 0) < 60_000 ? ' neuf' : ''}`} onClick={() => { notifsCache = notifsCache.filter((n) => n.dossier_id !== x.dossier_id); zoneAFocus = ZONE[x.type] ?? ''; setOuvert(false); onOuvrir(x.dossier_id) }}>
                <span className="notif-ic">{ICONE[x.type] ?? '🔔'}</span>
                <span className="notif-corps">
                  <b>{x.titre}</b><span>{x.corps.split('\n')[0]}</span>
                  {/* 16/12/2026 (propriétaire) : en bas, sur quel dossier : NOM - MARQUE MODÈLE - PLAQUE, puis quand */}
                  {(x.client || x.vehicule || x.plaque) && <span className="notif-ref">{[x.client || x.numero, x.vehicule, x.plaque].filter(Boolean).join(' - ')}</span>}
                  <small className="notif-quand">· {quandNotif(x.le)} · {ilYa(x.le)}</small></span>
                {!x.lu && <span className="notif-point" aria-label="non lue" />}
              </button></li>))}
          </ul>}
        </div>
      </>}
    </div>
  )
}

/** Ordinateur (≥ 1024 px) : vue « bureau » de l'accueil ; téléphone : la vue en colonne. */
function useEcranLarge(): boolean {
  const q = '(min-width: 1024px)'
  const [l, setL] = useState(() => typeof window !== 'undefined' && window.matchMedia(q).matches)
  useEffect(() => { const m = window.matchMedia(q), f = () => setL(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, [])
  return l
}

const TYPE_LIB: Record<string, [string, string]> = {
  message: ['Message', 'bleu'], piece: ['Pièce reçue', 'vert'], declaration: ['Déclaration', 'vert'], appel: ['Appel', 'violet'], technicien: ['Technicien', 'orange'],
  relance: ['Relance', 'gris'], rappel: ['À rappeler', 'rouge'], photos: ['Photos', 'gris'], etape: ['Étape', 'gris'], suivi: ['À traiter', 'rouge'],
}
/** 16/12/2026 : date et heure exactes de la notification (« mar. 16 déc. à 09 h 42 ») */
const quandNotif = (iso: string) => { const d = new Date(iso); return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Paris' })} à ${d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Paris' }).replace(':', ' h ')}` }
const ilYa = (iso: string) => { const m = Math.round((Date.now() - new Date(iso).getTime()) / 60_000); return m < 1 ? 'à l’instant' : m < 60 ? `il y a ${m} min` : m < 24 * 60 ? `il y a ${Math.round(m / 60)} h` : heureFr(iso) }

interface Stats { crees_auj: number; crees_jours: { j: string; n: number }[]; complets: number; incomplets: number; complets_auj: number; heures_moyenne: number | null; heures_mediane: number | null
  rg_auj: number; rg_en_cours: number; rg_jours: { j: string; n: number; dossiers: { id: string; numero: string | null; client: string | null; etape: string; le: string }[] }[]
  // 26/11/2026 (SQL 117)
  crees_30j?: number; rg_heures_accord?: number | null; par_etape?: Record<string, number>; interventions_7j?: number; interventions_auj?: number
  leads_auj?: number; leads_30j?: number; leads_a_traiter?: number; leads_transformes_30j?: number; leads_heures_dossier?: number | null; leads_sources?: Record<string, number> }
const duree = (h: number | null) => (h == null ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${Math.round(h)} h` : `${Math.floor(h / 24)} j ${Math.round(h % 24)} h`)
const jourCourt = (j: string) => new Date(`${j}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })
const NOM_ETAPE_COURT: Record<string, string> = { attente_verif_rg: 'À envoyer à Réseau Glace', chez_rg: 'Chez Réseau Glace', complement: 'Compléments demandés', acceptation: 'Acceptée par l’assurance', signature: 'À faire signer', intervention: 'Intervention à organiser', intervention_planifiee: 'Intervention planifiée', intervention_en_cours: 'Intervention en cours', intervention_terminee: 'Intervention terminée', attente_facturation: 'Facturation', termine_paye: 'Terminé · payé' }

/** Statistiques de l'app de saisie (26/11/2026) : créés aujourd'hui, dossiers complets et délai, envoyés à Réseau Glace (cliquable). */
function StatsSaisie({ token, session, onOuvrir, complet }: { token: string; session: string; onOuvrir: (id: string) => void; complet?: boolean }) {
  const [st, setSt] = useState<Stats | null>(() => garde<Stats>('stats')), [rg, setRg] = useState(false)
  useEffect(() => {
    const lire = () => void appel<{ stats: Stats | null }>({ action: 'stats', token, session }).then((r) => { memo.set('stats', r.stats); setSt(r.stats) }).catch(() => undefined)
    lire()
    const t = window.setInterval(() => { if (!document.hidden) lire() }, 60_000)
    window.addEventListener('saisie-message', lire)
    return () => { window.clearInterval(t); window.removeEventListener('saisie-message', lire) }
  }, [token, session])
  if (!st) return null
  const max = Math.max(1, ...st.crees_jours.map((x) => x.n))
  return (
    <>
      <div className="st-grille">
        <div className="st-carte">
          <span className="st-lib">Dossiers créés aujourd’hui</span>
          <b className="st-n">{st.crees_auj}</b>
          <div className="st-barres" aria-label="14 derniers jours">{[...st.crees_jours].reverse().map((x) => <i key={x.j} title={`${jourCourt(x.j)} : ${x.n}`} style={{ height: `${Math.max(6, (x.n / max) * 100)}%` }} className={x.j === st.crees_jours[0]?.j ? 'auj' : ''} />)}</div>
          <small>14 derniers jours</small>
        </div>
        <div className="st-carte">
          <span className="st-lib">Dossiers complets</span>
          <b className="st-n">{st.complets}<small> / {st.complets + st.incomplets}</small></b>
          <p className="st-txt">Avis d’impôt + attestation reçues en <b>{duree(st.heures_moyenne)}</b> en moyenne</p>
          <small>La moitié des dossiers : en moins de {duree(st.heures_mediane)} · {st.complets_auj} complété{st.complets_auj > 1 ? 's' : ''} aujourd’hui</small>
        </div>
        <button type="button" className="st-carte st-clic" onClick={() => setRg(true)}>
          <span className="st-lib">Envoyés à Réseau Glace aujourd’hui</span>
          <b className="st-n">{st.rg_auj}</b>
          <p className="st-txt">{st.rg_en_cours} dossier{st.rg_en_cours > 1 ? 's' : ''} en ce moment chez Réseau Glace</p>
          <small>Voir le détail jour par jour →</small>
        </button>
        {complet && <>
          <div className="st-carte">
            <span className="st-lib">Leads des pubs</span>
            <b className="st-n">{st.leads_auj ?? 0}<small> aujourd’hui</small></b>
            <p className="st-txt"><b>{st.leads_30j ?? 0}</b> reçus en 30 jours · <b>{st.leads_transformes_30j ?? 0}</b> devenus dossiers{st.leads_30j ? ` (${Math.round(((st.leads_transformes_30j ?? 0) / st.leads_30j) * 100)} %)` : ''}</p>
            <small>{st.leads_a_traiter ?? 0} à appeler · lead → dossier en {duree(st.leads_heures_dossier ?? null)} en moyenne</small>
          </div>
          <div className="st-carte">
            <span className="st-lib">Réseau Glace → accord de l’assurance</span>
            <b className="st-n">{duree(st.rg_heures_accord ?? null)}</b>
            <p className="st-txt">Délai moyen entre l’envoi à Réseau Glace et l’accord de l’assurance</p>
            <small>12 derniers mois</small>
          </div>
          <div className="st-carte">
            <span className="st-lib">Interventions</span>
            <b className="st-n">{st.interventions_auj ?? 0}<small> aujourd’hui</small></b>
            <p className="st-txt"><b>{st.interventions_7j ?? 0}</b> dans les 7 prochains jours</p>
            <small>{st.crees_30j ?? 0} dossiers créés en 30 jours</small>
          </div>
        </>}
      </div>
      {complet && st.par_etape && <div className="st-etapes">
        <b className="st-lib">Où en sont les dossiers en cours</b>
        {ETAPES_BUREAU.map((e) => { const n = st.par_etape?.[e.cle] ?? 0, max = Math.max(1, ...Object.values(st.par_etape ?? {})); return (
          <div key={e.cle} className={`st-etape${n ? '' : ' vide'}`}><span className={`etape e-${e.cle}`}><i aria-hidden="true" />{e.nom}</span><span className="st-barre"><i style={{ width: `${(n / max) * 100}%` }} /></span><b>{n}</b></div>) })}
      </div>}
      {rg && <div className="st-fond" onClick={() => setRg(false)}>
        <div className="st-modal" role="dialog" aria-label="Envoyés à Réseau Glace" onClick={(e) => e.stopPropagation()}>
          <div className="st-modal-tete"><b>Envoyés à Réseau Glace, jour par jour</b><button type="button" className="st-x" onClick={() => setRg(false)} aria-label="Fermer"></button></div>
          {st.rg_jours.map((d) => (
            <div key={d.j} className={`st-jour${d.n ? '' : ' vide'}`}>
              <div className="st-jour-tete"><span>{d.j === st.rg_jours[0]?.j ? 'Aujourd’hui' : jourCourt(d.j)}</span><b>{d.n}</b></div>
              {d.dossiers.map((x) => <button key={x.id} type="button" className="st-dossier" onClick={() => { setRg(false); onOuvrir(x.id) }}>
                <span>{x.client || x.numero}</span><span className={`st-etat${x.etape === 'attente_verif_rg' || x.etape === 'chez_rg' ? ' rg' : ' ok'}`}>{NOM_ETAPE_COURT[x.etape] ?? 'Autre étape'}</span></button>)}
            </div>))}
        </div>
      </div>}
    </>
  )
}

/** Onglet « Dashboard » (26/11/2026) : toutes les statistiques utiles + réglage des notifications du téléphone */
// 28/11/2026 : tableau de bord « application » : d'abord ce qu'il faut faire maintenant (gros boutons qui ouvrent la bonne liste),
// puis les chiffres du jour, puis le parcours de la semaine (du lead à la pose). Le détail complet est replié en bas.
/** 16/12/2026 : graphiques du tableau de bord de la saisie : dossiers par étape (camembert), dossiers créés sur 14 jours (barres),
 *  provenance des leads (camembert). Données déjà lues par le tableau de bord (stats + liste), aucun appel en plus. */
const COUL_ETAPE: Record<string, string> = { nouveau: '#94A3B8', attente_documents: '#F59E0B', attente_verif_rg: '#EA580C', chez_rg: '#7C3AED', complement: '#DB2777',
  acceptation: '#2563EB', signature: '#0891B2', intervention: '#0D9488', intervention_planifiee: '#16A34A', intervention_en_cours: '#65A30D', intervention_terminee: '#4D7C0F',
  attente_facturation: '#A16207', termine_paye: '#047857' }
// étape → filtre de la liste des dossiers (celles sans filtre ne sont pas cliquables)
const FILTRE_ETAPE: Record<string, string> = { nouveau: 'nouveaux', attente_documents: 'lien', attente_verif_rg: 'rg_a_envoyer', chez_rg: 'rg', complement: 'complement', acceptation: 'a_appeler', intervention_planifiee: 'planifies', attente_facturation: 'facturer', termine_paye: 'paye' }
const PALETTE = ['#4E8A2A', '#1D58B5', '#157A53', '#6E3FD1', '#0B7482', '#B4440B', '#64748B']
function Camembert({ parts, total, titre }: { parts: { nom: string; n: number; c: string; go?: () => void }[]; total: number; titre: string }) {
  let acc = 0
  const R = 52, C = 2 * Math.PI * R
  return (
    <div className="gs-donut">
      <svg viewBox="0 0 140 140" width="150" height="150" role="img" aria-label={titre}>
        <circle cx="70" cy="70" r={R} fill="none" stroke="#F1EFEC" strokeWidth="20" />
        {total > 0 && parts.map((p) => { const l = (p.n / total) * C, el = <circle key={p.nom} cx="70" cy="70" r={R} fill="none" stroke={p.c} strokeWidth="20" strokeDasharray={`${l} ${C - l}`} strokeDashoffset={-acc} transform="rotate(-90 70 70)" />; acc += l; return el })}
        <text x="70" y="68" textAnchor="middle" className="gs-donut-n">{total}</text>
        <text x="70" y="86" textAnchor="middle" className="gs-donut-l">au total</text>
      </svg>
      <ul className="gs-legende">{parts.map((p) => (
        <li key={p.nom}>{p.go ? <button type="button" onClick={p.go}><i style={{ background: p.c }} />{p.nom}<b>{p.n}</b></button> : <span><i style={{ background: p.c }} />{p.nom}<b>{p.n}</b></span>}</li>))}</ul>
    </div>
  )
}
function GraphesSaisie({ st, liste, onFiltre }: { st: Stats | null; liste: Ligne[] | null; onFiltre: (cle: string) => void }) {
  const parEtape = new Map<string, number>()
  for (const d of liste ?? []) { if (!ouvert(d)) continue; const e = etapeValide(d.etape_bureau); parEtape.set(e, (parEtape.get(e) ?? 0) + 1) }
  const etapes = ETAPES_BUREAU.filter((e) => parEtape.get(e.cle)).map((e) => ({ nom: e.nom, n: parEtape.get(e.cle)!, c: COUL_ETAPE[e.cle] ?? '#94A3B8', go: FILTRE_ETAPE[e.cle] ? () => onFiltre(FILTRE_ETAPE[e.cle]) : undefined }))
  const totalE = etapes.reduce((a, x) => a + x.n, 0)
  const jours = [...(st?.crees_jours ?? [])].reverse()
  const max = Math.max(1, ...jours.map((x) => x.n))
  const sources = Object.entries(st?.leads_sources ?? {}).sort((a, b) => b[1] - a[1])
  const top = sources.slice(0, 6), reste = sources.slice(6).reduce((a, [, n]) => a + n, 0)
  const partsS = [...top.map(([nom, n], i) => ({ nom, n, c: PALETTE[i % PALETTE.length] })), ...(reste ? [{ nom: 'Autres', n: reste, c: '#CBD5E1' }] : [])]
  const totalS = partsS.reduce((a, x) => a + x.n, 0)
  return (
    <section className="db-bloc gs">
      <div className={`gs-grille${totalS > 0 ? '' : ' gs-deux'}`}>
        <div className="gs-carte"><h3>Dossiers en cours par étape</h3><p className="db-aide">Cliquez une étape pour voir ses dossiers</p>
          {liste ? <Camembert parts={etapes} total={totalE} titre="Dossiers par étape" /> : <p className="muted">…</p>}</div>
        <div className="gs-carte gs-large"><h3>Dossiers créés · 14 derniers jours</h3><p className="db-aide">{st ? `${st.crees_auj} aujourd’hui · ${jours.reduce((a, x) => a + x.n, 0)} en 14 jours` : '…'}</p>
          <div className="gs-barres">{jours.map((x, i) => (
            <div key={x.j} className={`gs-barre${i === jours.length - 1 ? ' auj' : ''}`} title={`${jourCourt(x.j)} : ${x.n}`}>
              <b>{x.n || ''}</b><i style={{ height: `${Math.max(3, (x.n / max) * 100)}%` }} /><small>{new Date(`${x.j}T12:00:00`).toLocaleDateString('fr-FR', { day: 'numeric' })}</small></div>))}</div></div>
        {totalS > 0 && <div className="gs-carte"><h3>D’où viennent les leads</h3><p className="db-aide">30 derniers jours</p><Camembert parts={partsS} total={totalS} titre="Provenance des leads" /></div>}
      </div>
    </section>
  )
}

function Dashboard({ token, session, onOuvrir, vapid, aller }: { token: string; session: string; onOuvrir: (id: string) => void; vapid: string; aller: (v: Vue) => void }) {
  const charger = useCallback((jours: number) => appel<{ stats: StatsData | null }>({ action: 'stats_completes', token, session, jours }).then((r) => r.stats), [token, session])
  const [st, setSt] = useState<Stats | null>(garde<Stats>('stats'))
  const [liste, setListe] = useState<Ligne[] | null>(garde<Ligne[]>('liste'))
  useEffect(() => surMajBdg((m) => setListe((l) => (l ? l.map((x) => (x.id === m.id ? { ...x, verif_bdg: m.v as Ligne['verif_bdg'] } : x)) : l))), [])   // 16/12/2026 : Vérif BDG en direct
  const [sem, setSem] = useState<JourData | null>(garde<JourData>('jour7'))
  const [detail, setDetail] = useState(false)
  useEffect(() => {
    const lire = () => {
      void appel<{ stats: Stats | null }>({ action: 'stats', token, session }).then((r) => { memo.set('stats', r.stats); setSt(r.stats) }).catch(() => undefined)
      void appel<{ dossiers: Ligne[] }>({ action: 'liste', token, session }).then((r) => { memo.set('liste', r.dossiers); setListe(r.dossiers) }).catch(() => undefined)
      void appel<{ stats: JourData }>({ action: 'leads_jour', token, session, jours: 7 }).then((r) => { memo.set('jour7', r.stats); setSem(r.stats) }).catch(() => undefined)
    }
    lire(); const t = window.setInterval(() => { if (!document.hidden) lire() }, 60_000)
    return () => window.clearInterval(t)
  }, [token, session])
  const filtre = (cle: string) => { memo.set('filtre', cle); aller('dossiers') }
  const nRg = liste?.filter(rgAEnvoyer).length ?? null, nAppel = liste?.filter(aAppeler).length ?? null
  const taches = [
    { n: st?.leads_a_traiter ?? null, ic: <Megaphone />, titre: 'Leads à appeler', aide: 'Nouveaux contacts des pubs', go: () => aller('leads'), chaud: true },
    { n: nRg, ic: <Send />, titre: 'Dossiers à envoyer à Réseau Glace', aide: 'Avis d’impôt + attestation reçues', go: () => filtre('rg_a_envoyer') },
    { n: nAppel, ic: <Phone />, titre: 'Clients acceptés à appeler', aide: 'Fixer la date de pose', go: () => filtre('a_appeler') },
    { n: st?.interventions_auj ?? null, ic: <Wrench />, titre: 'Poses aujourd’hui', aide: 'Voir l’agenda', go: () => aller('agenda') },
  ]
  const rien = taches.every((t) => t.n === 0)
  const t = sem?.total
  const etapes = t ? [['Leads', t.leads], ['Appelés', t.appeles], ['Dossiers', t.dossiers], ['Réseau Glace', t.rg], ['Accord', t.accord], ['Posés', t.poses]] as [string, number][] : []
  const auj = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
  return (
    <div className="db">
      <div className="db-tete"><div><h1>Bonjour</h1><p>{auj.charAt(0).toUpperCase() + auj.slice(1)}</p></div><span className="sb-direct"><i />En direct</span></div>

      <section className="db-bloc">
        <h2>À faire maintenant</h2>
        {rien ? <p className="db-rien"><Check /> Tout est à jour.</p> : <div className="db-taches">
          {taches.map((x) => (
            <button key={x.titre} type="button" className={`db-tache${x.n ? (x.chaud ? ' chaud' : ' actif') : ' zero'}`} onClick={x.go}>
              <span className="db-tache-ic">{x.ic}</span>
              <span className="db-tache-txt"><b>{x.titre}</b><small>{x.aide}</small></span>
              <span className="db-tache-n">{x.n ?? '…'}</span>
              <ArrowRight className="db-chevron" />
            </button>))}
        </div>}
      </section>

      <section className="db-bloc">
        <h2>Aujourd’hui</h2>
        <div className="db-tuiles">
          <div className="db-tuile"><b>{st?.leads_auj ?? '…'}</b><span>Leads reçus</span></div>
          <div className="db-tuile"><b>{st?.crees_auj ?? '…'}</b><span>Dossiers créés</span></div>
          <div className="db-tuile"><b>{st?.complets_auj ?? '…'}</b><span>Dossiers complets</span></div>
          <div className="db-tuile"><b>{st?.rg_auj ?? '…'}</b><span>Envoyés à Réseau Glace</span></div>
        </div>
      </section>

      {/* 16/12/2026 (propriétaire) : de vrais graphiques, comme le tableau de bord du CRM */}
      <GraphesSaisie st={st} liste={liste} onFiltre={filtre} />

      {t && <section className="db-bloc">
        <h2>Les 7 derniers jours</h2>
        <p className="db-aide">Du lead jusqu’à la pose du pare-brise</p>
        <div className="db-parcours">
          {etapes.map(([nom, n], i) => (
            <div key={nom} className="db-etape">
              <span className="db-etape-nom">{nom}</span>
              <span className="db-etape-barre"><i style={{ width: `${t.leads ? Math.max(2, (n / t.leads) * 100) : 0}%` }} /></span>
              <b>{n}</b>
              <small>{i === 0 ? '' : t.leads ? `${Math.round((n / t.leads) * 100)} %` : ''}</small>
            </div>))}
        </div>
      </section>}

      <button type="button" className="db-plus" onClick={() => setDetail((d) => !d)} aria-expanded={detail}>{detail ? 'Masquer les statistiques détaillées' : 'Voir toutes les statistiques'}</button>
      {detail && <><StatsSaisie token={token} session={session} onOuvrir={onOuvrir} /><StatsCompletes charger={charger} /></>}
      {/* téléphone : bloc complet (état + notification test) ; ordinateur : seulement s'il reste à activer */}
      <div className="sb-notif"><Notifications token={token} session={session} vapid={vapid} simple={grandEcran()} /></div>
    </div>
  )
}

/** Accueil sur ORDINATEUR (26/11/2026) : simple. Tout ce qui arrive est dans la cloche (en haut à droite), avec un son. */
function AccueilBureau({ onNouveau, onChercher, reglages, stats }: { onNouveau: () => void; onChercher: () => void; reglages: React.ReactNode; stats: React.ReactNode }) {
  return (
    <div className="sb">
      <div className="sb-tete">
        <div className="sb-titre"><h1>Dossiers</h1><span className="sb-direct"><i />En direct</span></div>
      </div>
      <div className="sb-deux">
        <button type="button" className="sb-gros rouge" onClick={onNouveau}><span>＋</span><b>Nouveau dossier</b><small>Le client reçoit son lien tout de suite</small></button>
        <button type="button" className="sb-gros" onClick={onChercher}><span>🔎</span><b>Rechercher un dossier</b><small>Nom, téléphone, plaque, n° de dossier</small></button>
      </div>
      {stats}
      <p className="sb-aide">🔔 Toutes les notifications arrivent dans la <b>cloche</b>, en haut à droite, en direct.</p>
      <div className="sb-notif">{reglages}</div>
    </div>
  )
}

/** « À faire » : tout ce qui s'est passé sur les dossiers et n'a pas encore été vu. Rien n'est perdu si une notification n'arrive pas. */
/** 01/12/2026 : avis « expert d'assurance » (IA) sur les circonstances. Signale seulement (vandalisme possible, texte trop vague) :
 *  ne propose jamais de changer les faits, seulement des précisions à demander au client. */
interface Avis { lecture: 'bris_accidentel' | 'vandalisme_possible' | 'trop_vague'; risque: 'faible' | 'moyen' | 'eleve'; explication: string; alerte: string; questions: string[] }
const LECTURE: Record<Avis['lecture'], string> = { bris_accidentel: '✅ Lu comme un bris accidentel', vandalisme_possible: '⚠️ Peut être lu comme du vandalisme', trop_vague: '❓ Trop vague pour l’assurance' }
function AvisExpert({ token, session, texte, lieu, elements }: { token: string; session: string; texte: string; lieu?: string | null; elements?: string[] | null }) {
  const [avis, setAvis] = useState<Avis | null>(null), [pour, setPour] = useState(''), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const t = texte.trim()
  if (t.length < CIRCONSTANCES_MIN) return null
  const perime = !!avis && pour !== t
  return (
    <div className="avis-expert">
      {(!avis || perime) && <button type="button" className="btn ghost small" disabled={busy} onClick={async () => {
        setBusy(true); setErr('')
        try { const r = await appel<{ avis: Avis }>({ action: 'circonstances_ia', token, session, texte: t, lieu: lieu ?? null, elements: elements ?? [] }); setAvis(r.avis); setPour(t) } catch (e) { setErr((e as Error).message) }
        setBusy(false)
      }}>{busy ? 'Analyse…' : perime ? '🔍 Relancer l’avis de l’expert (texte modifié)' : '🔍 Avis de l’expert assurance (IA)'}</button>}
      {avis && !perime && <div className={`avis-carte ${avis.lecture}`} role="status">
        <b>{LECTURE[avis.lecture]}</b>{avis.risque !== 'faible' && <span className="muted small"> · risque {avis.risque === 'eleve' ? 'élevé' : 'moyen'}</span>}
        <p>{avis.explication}</p>
        {avis.alerte && <p className="avis-alerte">{avis.alerte}</p>}
        {avis.questions.length > 0 && <><span className="muted small">À demander au client :</span><ul>{avis.questions.map((q) => <li key={q}>{q}</li>)}</ul></>}
        <span className="muted small">Avis indicatif. Écrivez toujours les faits tels que le client les raconte.</span>
      </div>}
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 02/12/2026 : dates d'une photo du client : PRISE (date du fichier, appareil photo ou galerie) et REÇUE (envoi) */
function datesPhoto(p: { recu?: string; prise?: string | null; mode?: string | null }): { court: string; long: string; vieille: boolean } {
  const f = (iso: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', ...o }).format(new Date(iso))
  const jourDe = (iso: string) => f(iso, { year: 'numeric', month: '2-digit', day: '2-digit' })
  const auj = jourDe(new Date().toISOString()), hier = jourDe(new Date(Date.now() - 86400_000).toISOString())
  const quand = (iso: string) => `${jourDe(iso) === auj ? 'aujourd’hui' : jourDe(iso) === hier ? 'hier' : `le ${f(iso, { day: 'numeric', month: 'short' })}`} à ${f(iso, { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')}`
  const prise = p.prise ?? p.recu ?? null, recu = p.recu ?? null
  if (!prise) return { court: '', long: '', vieille: false }
  const ecart = recu ? (Date.parse(recu) - Date.parse(prise)) / 3600_000 : 0
  const vieille = ecart > 12   // prise bien avant l'envoi (photo de la galerie)
  const court = jourDe(prise) === auj ? `auj. ${f(prise, { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')}` : jourDe(prise) === hier ? 'hier' : f(prise, { day: 'numeric', month: 'short' })
  const long = `Prise ${quand(prise)}${recu && Math.abs(ecart) > 0.25 ? ` · reçue ${quand(recu)}` : ''}${vieille ? ' · ⚠️ photo ancienne (galerie), pas prise au moment de l’envoi' : ''}`
  return { court, long, vieille }
}

/** 02/12/2026 : nom de chaque pièce demandable (demandes en cours) */
// 09/12/2026 : noms adaptés à ce que la saisie a coché (custode, vitre gauche, lunette…) : supabase/functions/_shared/photos-vitrage.ts
const grosPlan = (z: Zone) => titreGrosPlan(z).replace(/^Le g/, 'G')
const nomPiece = (z: Zone): Record<string, string> => ({ cl_carte_grise: 'Avis d’impôt', cl_memo_assurance: 'Taxe foncière', cl_bris_2: grosPlan(z), cl_bris_3: 'Kilométrage (compteur)', cl_bris_1: `Plan large (${courtPlanLarge(z)})` })

/** 02/12/2026 : le nom de chaque photo du client (au lieu de « Photo 2 ») */
const nomPhoto = (z: Zone): Record<string, string> => ({ cl_bris_2: grosPlan(z), cl_bris_3: 'Kilométrage (compteur)', cl_bris_1: `Plan large (${courtPlanLarge(z)})`, cl_bris_4: 'Photo supplémentaire 1', cl_bris_5: 'Photo supplémentaire 2', cl_bris_6: 'Photo supplémentaire 3' })
const COURT_PHOTO: Record<string, string> = { cl_bris_2: 'Gros plan', cl_bris_3: 'Kilométrage', cl_bris_1: 'Plan large', cl_bris_4: 'Supp. 1', cl_bris_5: 'Supp. 2', cl_bris_6: 'Supp. 3' }

/** 02/12/2026 : envoyer au client le lien pour laisser un avis Google (e-mail seulement) */
function AvisGoogle({ envoyer, email }: { envoyer: () => Promise<string>; email: string | null }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  return <div style={{ display: 'grid', gap: 8 }}>
    <button type="button" className="btn primary" disabled={busy || !email} onClick={async () => {
      setBusy(true); setMsg(null)
      try { const le = await envoyer(); setMsg({ ok: true, t: `E-mail d’avis envoyé à ${email} à ${new Date(le).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }).replace(':', ' h ')}.` }) } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
      setBusy(false)
    }}>{busy ? 'Envoi…' : '✉️ Envoyer le lien d’avis Google'}</button>
    {!email && <p className="muted small" style={{ margin: 0 }}>Pas d’e-mail pour ce client.</p>}
    {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status" style={{ margin: 0 }}>{msg.t}</p>}
  </div>
}

/** 02/12/2026 : redemander au client une ou plusieurs photos / pièces (e-mail + SMS avec son lien ; marquées « à refaire » dans son espace) */
const aDemander = (z: Zone): { k: string; nom: string; aide: string; ic: string; photo: boolean }[] => [
  { k: 'cl_bris_2', nom: z.court === 'pare-brise' ? 'Gros plan de l’impact' : grosPlan(z), aide: z.court === 'pare-brise' ? 'L’impact bien net, de près' : `Les dégâts sur ${z.nom}, de près`, ic: '🔍', photo: true },
  { k: 'cl_bris_3', nom: 'Kilométrage', aide: 'Le compteur du tableau de bord', ic: '⏱️', photo: true },
  { k: 'cl_bris_1', nom: 'Plan large', aide: aidePlanLarge(z), ic: '🚗', photo: true },
]
function DemanderPhotos({ envoyer, zone }: { envoyer: (slots: string[], note: string) => Promise<string>; zone: Zone }) {
  const A_DEMANDER = aDemander(zone)
  const [ouvert, setOuvert] = useState(false), [choix, setChoix] = useState<string[]>([]), [note, setNote] = useState(''), [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const photos = A_DEMANDER.filter((x) => x.photo).map((x) => x.k)
  const toutes = photos.every((p) => choix.includes(p))
  const bascule = (k: string) => setChoix((c) => (c.includes(k) ? c.filter((x) => x !== k) : [...c, k]))
  if (!ouvert) return <>{msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}<button type="button" className="btn saisie-renvoyer" onClick={() => { setOuvert(true); setMsg(null) }}>📷 Demander des photos au client</button></>
  return (
    <div className="dp">
      <div className="dp-tete">
        <div><b>Que demander au client ?</b><span>Touchez une ou plusieurs pièces.</span></div>
        <button type="button" className="dp-tout" onClick={() => setChoix((c) => (toutes ? c.filter((x) => !photos.includes(x)) : [...new Set([...c, ...photos])]))}>{toutes ? 'Retirer les 3 photos' : 'Les 3 photos'}</button>
      </div>
      <div className="dp-grille" role="group" aria-label="Pièces à demander">{A_DEMANDER.map((x) => {
        const on = choix.includes(x.k)
        return <button key={x.k} type="button" className={`dp-tuile${on ? ' on' : ''}`} aria-pressed={on} onClick={() => bascule(x.k)}>
          <span className="dp-ic" aria-hidden="true">{x.ic}</span>
          <span className="dp-txt"><b>{x.nom}</b><small>{x.aide}</small></span>
          <span className="dp-coche" aria-hidden="true">{on ? '✓' : ''}</span>
        </button>
      })}</div>
      <input className="dp-note" value={note} maxLength={200} placeholder="Précision facultative (ex. : photo floue, refaites-la de jour)" onChange={(e) => setNote(e.target.value)} />
      <div className="dp-pied">
        <span className="muted small">E-mail + SMS au client avec son lien ; ces pièces passent « à refaire » dans son espace.</span>
        <div className="dp-btns">
          <button type="button" className="btn ghost small" disabled={busy} onClick={() => setOuvert(false)}>Annuler</button>
          <button type="button" className="btn primary small" disabled={busy || !choix.length} onClick={async () => {
            setBusy(true)
            try { const c = await envoyer(choix, note.trim()); setMsg({ ok: true, t: `Demande envoyée au client (${c === 'email+sms' ? 'SMS + e-mail' : c}).` }); setOuvert(false); setChoix([]); setNote('') } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
            setBusy(false)
          }}>{busy ? 'Envoi…' : choix.length ? `Envoyer (${choix.length})` : 'Choisissez une pièce'}</button>
        </div>
      </div>
      {msg && !msg.ok && <p className="error small">{msg.t}</p>}
    </div>
  )
}

/** 01/12/2026 : lieu du sinistre (obligatoire), ajouté ou corrigé depuis la fiche */
function LieuFiche({ lieu, enregistrer }: { lieu: string | null; enregistrer: (lieu: string, insee: string | null) => Promise<void> }) {
  const [modif, setModif] = useState(false), [v, setV] = useState<{ label: string; insee: string | null }>({ label: lieu ?? '', insee: null }), [busy, setBusy] = useState(false), [err, setErr] = useState('')
  if (!modif) return <div className="saisie-ligne"><span className="muted">Lieu du sinistre</span><span>{lieu || <b className="error">À renseigner</b>} <button type="button" className="btn ghost small" style={{ width: 'auto' }} onClick={() => { setV({ label: lieu ?? '', insee: null }); setModif(true) }}>{lieu ? 'Modifier' : 'Ajouter'}</button></span></div>
  return (
    <div style={{ display: 'grid', gap: 6, margin: '6px 0' }}>
      <CommuneInput value={v.label} requis label="Lieu du sinistre" aide={LIEU_AIDE} onChange={(c) => setV(c)} disabled={busy} />
      <div style={{ display: 'flex', gap: 8 }}>
        <button type="button" className="btn primary small" style={{ width: 'auto' }} disabled={busy || !v.label.trim()} onClick={async () => { if (!lieuOk(v.label, v.insee)) { setErr(LIEU_ERREUR); return } setBusy(true); setErr(''); try { await enregistrer(v.label.trim(), v.insee); setModif(false) } catch (e) { setErr((e as Error).message) } setBusy(false) }}>{busy ? '…' : 'Enregistrer'}</button>
        <button type="button" className="btn ghost small" style={{ width: 'auto' }} disabled={busy} onClick={() => setModif(false)}>Annuler</button>
      </div>
      {err && <p className="error small">{err}</p>}
    </div>
  )
}

/** 01/12/2026 (SQL 134) : pose terminée (repérée toute seule) → rappel ; le remerciement part SEULEMENT sur ce clic */
function MerciSaisie({ aEnvoyer, envoyeLe, envoyer }: { aEnvoyer: boolean; envoyeLe: string | null; envoyer: () => Promise<{ sms?: boolean; email?: boolean } | null> }) {
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  if (envoyeLe && !msg) return <p className="muted small" style={{ margin: '8px 0 0' }}>✓ Remerciement envoyé au client le {new Date(envoyeLe).toLocaleDateString('fr-FR', { timeZone: 'Europe/Paris' })}.</p>
  if (!aEnvoyer && !msg) return null
  return (
    <div className="tc-merci" style={{ display: 'grid', gap: 8 }}>
      {!msg && <span>⚠️ Pose terminée : envoyez le remerciement au client (intervention terminée, son cadeau dans les prochains jours, lien pour l’avis Google). Rien ne part tout seul.</span>}
      {!msg && <button type="button" className="btn primary small" style={{ justifySelf: 'start', width: 'auto' }} disabled={busy} onClick={async () => {
        setBusy(true)
        try { const r = await envoyer(); setMsg({ ok: true, t: `Remerciement envoyé : ${[r?.sms ? 'SMS' : '', r?.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'aucun envoi possible (ni portable ni e-mail valide)'}.` }) } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
        setBusy(false)
      }}>{busy ? 'Envoi…' : '✉️ Envoyer le remerciement au client'}</button>}
      {msg && <span className={msg.ok ? '' : 'error'}>{msg.t}</span>}
    </div>
  )
}

function AFaire({ token, session, onOuvrir }: { token: string; session: string; onOuvrir: (id: string) => void }) {
  const [l] = useAlertes(token, session)
  if (!l.length) return null
  return (
    <div className="saisie-afaire" aria-label="À faire">
      <div className="saisie-afaire-titre"><b>À faire</b><span className="pastille">{l.length}</span></div>
      <ul className="saisie-liste">
        {l.map((a) => (
          <li key={a.dossier_id}><button type="button" onClick={() => onOuvrir(a.dossier_id)}>
            <span><b>{ICONE[a.type] ?? '🔔'} {a.client}</b><span className="muted small">{a.texte} · {heureFr(a.le)}</span></span>
            {a.n > 1 && <span className="pastille">{a.n}</span>}
          </button></li>
        ))}
      </ul>
    </div>
  )
}

/** Adresse qui reçoit chaque alerte par e-mail, en plus de la notification du téléphone */
function EmailAlerte({ token, session, initial }: { token: string; session: string; initial: string }) {
  const [email, setEmail] = useState(initial)
  const [etat, setEtat] = useState<'' | 'busy' | 'ok'>('')
  const [err, setErr] = useState('')
  async function enregistrer() {
    setEtat('busy'); setErr('')
    try { await appel({ action: 'email', token, session, email: email.trim() }); setEtat('ok') } catch (e) { setErr((e as Error).message); setEtat('') }
  }
  return (
    <div className="saisie-email">
      <label>E-mail pour recevoir aussi les alertes
        <span className="saisie-lien"><input type="email" inputMode="email" autoCapitalize="none" autoComplete="email" value={email} placeholder="vous@exemple.fr" maxLength={254} onChange={(e) => { setEmail(e.target.value); setEtat('') }} />
          <button type="button" className="btn" disabled={etat === 'busy'} onClick={() => void enregistrer()}>{etat === 'ok' ? 'Enregistré ✓' : etat === 'busy' ? '…' : 'Enregistrer'}</button></span>
      </label>
      <p className="muted small" style={{ margin: 0 }}>Message du bureau, document reçu, déclaration terminée, client relancé : chaque alerte arrive ici par e-mail, même si le téléphone ne sonne pas.</p>
      {err && <p className="error" role="alert">{err}</p>}
    </div>
  )
}

/** 15/12/2026 (demande du propriétaire) : pose faite mais appel à facturation pas parti (pose marquée par le bureau, photos incomplètes…) :
 *  la saisie demande sa facture au technicien (notification + e-mail « Appel à facturation », une seule fois par pose). */
function FacturerSaisie({ envoyer }: { envoyer: () => Promise<{ push?: number; email?: boolean }> }) {
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  return (
    <div className="saisie-ligne" style={{ flexWrap: 'wrap', gap: 8 }}>
      <span className="muted">Facturation technicien</span>
      <span style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
        <span>Pas encore demandée</span>
        <button type="button" className="btn small primary" style={{ width: 'auto' }} disabled={busy} onClick={async () => {
          if (!window.confirm('Demander sa facture au technicien pour ce dossier ? (notification + e-mail, une seule fois)')) return
          setBusy(true); setMsg(null)
          try { const r = await envoyer(); setMsg({ ok: true, t: `Envoyé au technicien : ${[Number(r.push) > 0 ? 'notification' : '', r.email ? 'e-mail' : ''].filter(Boolean).join(' + ') || 'fait'}.` }) }
          catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
          setBusy(false)
        }}>{busy ? 'Envoi…' : '💶 Demander sa facture au technicien'}</button>
        {msg && <small className={msg.ok ? '' : 'err'} role="status">{msg.t}</small>}
      </span>
    </div>
  )
}
