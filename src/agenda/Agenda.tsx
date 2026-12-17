import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { supabase } from '../supabase'
import { qProfiles } from '../offline/queries'
import type { Dossier, Profile } from '../dossiers/types'
import { STATUTS_DOSSIER } from '../dossiers/types'
import { DEPS_IDF } from '../tarifs/grille'
import { isoDate } from '../rdv/suggestions'
import Tournees from './Tournees'
import JourTrajets from './JourTrajets'
import { versLigneCalibrage, versLigneSuspendue } from '../../supabase/functions/_shared/agenda-suspendue'
import PrevenirClient from '../rappel/PrevenirClient'
import { DateHeureChamp } from '../ui/DateChamp'

// Agenda (refait le 02/12/2026 « dans l'esprit Google Agenda », demande du propriétaire) : vues Jour / Semaine / Mois,
// grille horaire avec les rendez-vous en blocs (hauteur = durée), trait rouge de l'heure actuelle, bouton « Aujourd'hui »,
// barre latérale avec mini-calendrier et la liste des techniciens (cocher / décocher, une couleur chacun).
// Le MÊME composant sert le CRM et l'app de saisie (source = serveur de la saisie, sans prix partenaire).
type Ligne = Pick<Dossier, 'id' | 'numero' | 'statut' | 'technicien_id' | 'client_nom' | 'client_prenom' | 'date_intervention' | 'heure_intervention' | 'rdv_commune' | 'rdv_adresse' | 'client_adresse' | 'plaque' | 'marque' | 'modele' | 'sent_to_tech_at'>
  & { tech_contact_id?: string | null; heure_fin_intervention?: string | null; prix_partenaire?: number | null; rdv_code_insee?: string | null; rdv_lat?: number | null; rdv_lon?: number | null; /** pose prévue mais suspendue (SQL 138) */ suspendue?: string; /** 02/12/2026 : rendez-vous de calibrage (nom du calibreur) */ calibrage?: string; /** 07/12/2026 : rappel téléphonique (lead ou client) affiché dans la grille */ rappel?: RappelAgenda }
type Vue = 'jour' | 'semaine' | 'mois' | 'planning'

const COULEURS = ['#039BE5', '#33B679', '#F4511E', '#8E24AA', '#E67C73', '#0B8043', '#3F51B5', '#F6BF26', '#D50000', '#616161']
const SANS_TECH = '__none', CAL = '__cal', RAP = '__rap'
const H_DEB = 7, H_FIN = 21, PX_H = 52   // grille de 7 h à 21 h, 52 px par heure
const DUREE_DEFAUT = 90                    // minutes, quand l'heure de fin n'est pas connue
const JOURS_COURTS = ['lun.', 'mar.', 'mer.', 'jeu.', 'ven.', 'sam.', 'dim.']

const ajoute = (d: Date, n: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)
const lundiDe = (d: Date) => ajoute(new Date(d.getFullYear(), d.getMonth(), d.getDate()), -((d.getDay() + 6) % 7))
const memeJour = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
const minutesDe = (t?: string | null) => (t ? Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)) : null)
const hFr = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`
const depDe = (l: Ligne) => (l.rdv_code_insee ? l.rdv_code_insee.slice(0, 2) : /\b(\d{2})\d{3}\b/.exec(`${l.rdv_adresse ?? ''} ${l.client_adresse ?? ''}`)?.[1] ?? '')
const techDe = (l: Ligne) => (l.rappel ? RAP : l.calibrage ? CAL : l.tech_contact_id || l.technicien_id || SANS_TECH)
const couleurDe = (cle: string) => { if (cle === SANS_TECH) return '#9AA0A6'; if (cle === CAL) return '#7B1FA2'; if (cle === RAP) return '#E8A100'; let h = 0; for (const c of cle) h = (h * 31 + c.charCodeAt(0)) >>> 0; return COULEURS[h % COULEURS.length]! }
const nomClient = (l: Ligne) => [l.client_prenom, l.client_nom].filter(Boolean).join(' ') || l.numero || 'Client'

/** 07/12/2026 : un rappel téléphonique devient un petit bloc de 20 min dans la grille (heure locale) */
const pad2 = (n: number) => String(n).padStart(2, '0')
const versLocalA = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}T${pad2(d.getHours())}:${pad2(d.getMinutes())}`
export function versLigneRappel(r: RappelAgenda): Ligne {
  const d = new Date(r.quand), f = new Date(d.getTime() + (r.type === 'principe' ? 60 : 20) * 60_000)   // 09/12/2026 : rendez-vous de principe = 1 h
  const [prenom, ...reste] = r.nom.split(' ')
  return { id: r.id, numero: null, statut: '' as Ligne['statut'], technicien_id: null, client_prenom: prenom ?? null, client_nom: reste.join(' ') || null,
    date_intervention: isoDate(d), heure_intervention: `${pad2(d.getHours())}:${pad2(d.getMinutes())}:00`, heure_fin_intervention: f.getDate() === d.getDate() ? `${pad2(f.getHours())}:${pad2(f.getMinutes())}:00` : '23:59:00',
    rdv_commune: null, rdv_adresse: null, client_adresse: null, plaque: null, marque: null, modele: null, sent_to_tech_at: null, rappel: r } as unknown as Ligne
}

/** Période chargée pour une vue */
export function periode(vue: Vue, ancre: Date): { du: Date; au: Date } {
  if (vue === 'jour') return { du: ancre, au: ancre }
  if (vue === 'semaine') { const l = lundiDe(ancre); return { du: l, au: ajoute(l, 6) } }
  if (vue === 'planning') return { du: ancre, au: ajoute(ancre, 13) }   // 12/12/2026 : vue « Planning » de Google Agenda, 2 semaines
  const l = lundiDe(new Date(ancre.getFullYear(), ancre.getMonth(), 1)); return { du: l, au: ajoute(l, 41) }
}
/** Titre de la barre : « décembre 2026 », « 30 nov. – 6 déc. 2026 », « mercredi 2 décembre 2026 » */
export function titreVue(vue: Vue, ancre: Date): string {
  if (vue === 'jour') return ancre.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
  if (vue === 'mois') return ancre.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })
  if (vue === 'planning') { const f = ajoute(ancre, 13); return `${ancre.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} – ${f.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}` }
  const l = lundiDe(ancre), d = ajoute(l, 6)
  return l.getMonth() === d.getMonth() ? `${l.getDate()} – ${d.getDate()} ${d.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}`
    : `${l.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} – ${d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' })}`
}
/** Rendez-vous qui se chevauchent côte à côte (comme Google Agenda) : colonne et nombre de colonnes de chaque bloc */
export function disposer<T extends { debut: number; fin: number }>(evs: T[]): (T & { col: number; cols: number })[] {
  const tri = [...evs].sort((a, b) => a.debut - b.debut || b.fin - a.fin)
  const out: (T & { col: number; cols: number })[] = []
  let groupe: (T & { col: number; cols: number })[] = [], finGroupe = -1
  const fermer = () => { const n = Math.max(1, ...groupe.map((g) => g.col + 1)); groupe.forEach((g) => { g.cols = n }); out.push(...groupe); groupe = [] }
  for (const e of tri) {
    if (groupe.length && e.debut >= finGroupe) { fermer(); finGroupe = -1 }
    const prises = new Set(groupe.filter((g) => g.fin > e.debut).map((g) => g.col))
    let col = 0; while (prises.has(col)) col++
    groupe.push({ ...e, col, cols: 1 }); finGroupe = Math.max(finGroupe, e.fin)
  }
  if (groupe.length) fermer()
  return out
}

/** 26/11/2026 : le MÊME agenda dans l'app de saisie (lien /saisie), données lues par le serveur de la saisie (sans prix partenaire). */
export interface AgendaSource {
  charger: (du: string, au: string) => Promise<{ lignes: unknown[]; noms: Record<string, string>; profils: { id: string; nom: string }[]; rappels?: RappelAgenda[] }>
  ouvrir: (id: string) => void
  /** 02/12/2026 : ouvrir la liste des leads (rappel d'un lead) */ leads?: () => void
  /** 12/12/2026 (« comme Google Agenda ») : créer un rendez-vous, à un jour et une heure si on a cliqué dans la grille */ creer?: (quand?: Date) => void
  /** déplacer un rappel ou un rendez-vous de principe (glisser-déposer ou « Déplacer ») */ deplacer?: (r: RappelAgenda, quand: Date, prevenir: boolean) => Promise<void>
  /** supprimer un rappel client ou un rendez-vous de principe */ supprimer?: (r: RappelAgenda) => Promise<void>
}
/** 02/12/2026 : rappel à faire par la saisie (lead « À rappeler » ou rappel client d'un dossier), affiché sous l'agenda */
export interface RappelAgenda { id: string; type: 'lead' | 'dossier' | 'principe'; quand: string; nom: string; telephone: string | null; detail: string; dossier_id?: string; lead_id?: string }

export default function Agenda({ source }: { source?: AgendaSource } = {}) {
  const navRouteur = useNavigate()
  const ouvrir = (id: string) => (source ? source.ouvrir(id) : navRouteur(`/dossiers/${id}`))
  const etroit = typeof window !== 'undefined' && window.innerWidth < 760
  const [vue, setVue] = useState<Vue>(etroit ? 'jour' : 'semaine')
  const [ancre, setAncre] = useState(() => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate()) })
  const [mode, setMode] = useState<'agenda' | 'tournees'>('agenda')
  const [lignes, setLignes] = useState<Ligne[] | null>(null)
  const [rappels, setRappels] = useState<RappelAgenda[] | null>(null)
  const [profils, setProfils] = useState<Profile[]>([])
  const [noms, setNoms] = useState<Record<string, string>>({})
  const [caches, setCaches] = useState<Set<string>>(() => new Set())   // techniciens décochés
  const [zone, setZone] = useState(''), [statut, setStatut] = useState('')
  const [err, setErr] = useState('')
  const [lateral, setLateral] = useState(!etroit)
  const [trajets, setTrajets] = useState(false)
  const [maintenant, setMaintenant] = useState(() => new Date())
  useEffect(() => { const t = setInterval(() => setMaintenant(new Date()), 60_000); return () => clearInterval(t) }, [])
  // 12/12/2026 : fiche rapide d'un événement (clic), déplacement (glisser ou « Déplacer »), comme Google Agenda — app de saisie seulement
  const [apercu, setApercu] = useState<Ligne | null>(null)
  const [depl, setDepl] = useState<{ r: RappelAgenda; v: string; prevenir: boolean; busy: boolean; err: string } | null>(null)
  const [glisse, setGlisse] = useState<{ id: string; jour: string; debut: number; bouge: boolean } | null>(null)
  const glisseRef = useRef<{ id: string; y0: number; x0: number; debut0: number; jour0: string; l: Ligne } | null>(null)

  useEffect(() => { if (source) return; void supabase.from('contacts').select('id,prenom,nom,entreprise').in('type', ['Technicien', 'Partenaire technicien']).then(({ data }) => setNoms(Object.fromEntries(((data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]).map((c) => [c.id, c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ')])))) }, [])
  useEffect(() => { if (source) return; qProfiles().then((p) => setProfils(p.filter((x) => x.role === 'technicien'))).catch(() => undefined) }, [])

  const { du, au } = periode(vue, ancre)
  const duIso = isoDate(du), auIso = isoDate(au)
  const charger = useCallback(async () => {
    if (source) {
      try { const r = await source.charger(duIso, auIso); setErr(''); setLignes(r.lignes as Ligne[]); setRappels(r.rappels ?? null); setNoms(r.noms); setProfils(r.profils as Profile[]) }
      catch (e) { setErr((e as Error).message) }
      return
    }
    const [{ data, error }, su] = await Promise.all([supabase.from('dossiers')
      .select('id,numero,statut,technicien_id,tech_contact_id,client_nom,client_prenom,date_intervention,heure_intervention,heure_fin_intervention,rdv_commune,rdv_adresse,rdv_code_insee,rdv_lat,rdv_lon,client_adresse,plaque,marque,modele,prix_partenaire,sent_to_tech_at')
      .gte('date_intervention', duIso).lte('date_intervention', auIso).order('heure_intervention'),
      // 02/12/2026 (SQL 138) : poses prévues mais suspendues, à leur date d'origine
      supabase.from('dossiers').select('id,numero,statut,technicien_id,tech_contact_id,client_nom,client_prenom,pose_suspendue_date,pose_suspendue_heure,pose_suspendue_raison,pose_suspendue_note,rdv_commune,rdv_adresse,rdv_code_insee,client_adresse,plaque,marque,modele')
        .not('pose_suspendue_at', 'is', null).gte('pose_suspendue_date', duIso).lte('pose_suspendue_date', auIso).then((r) => r, () => ({ data: null }))])
    const suspendues = ((su.data ?? []) as Record<string, unknown>[]).map(versLigneSuspendue) as unknown as Ligne[]
    // 02/12/2026 : rendez-vous de calibrage (date fixée par le bureau, peut différer de la pose)
    let calibrages: Ligne[] = []
    const cm = await supabase.from('cal_missions').select('dossier_id,contact_id,prevu_at,rapport_at').is('annule_at', null).not('prevu_at', 'is', null)
      .gte('prevu_at', `${duIso}T00:00:00`).lte('prevu_at', `${auIso}T23:59:59`).then((r) => r, () => ({ data: null }))
    const ms = (cm.data ?? []) as { dossier_id: string; contact_id: string; prevu_at: string; rapport_at: string | null }[]
    if (ms.length) {
      const [dd, cc] = await Promise.all([
        supabase.from('dossiers').select('id,numero,statut,client_nom,client_prenom,rdv_commune,rdv_adresse,rdv_code_insee,client_adresse,plaque,marque,modele').in('id', ms.map((m) => m.dossier_id)),
        supabase.from('contacts').select('id,prenom,nom,entreprise').in('id', ms.map((m) => m.contact_id)),
      ])
      const nomC = (id: string) => { const c = ((cc.data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[]).find((x) => x.id === id); return c ? c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') : 'Calibreur' }
      calibrages = ms.flatMap((m) => { const d = ((dd.data ?? []) as (Ligne & { id: string })[]).find((x) => x.id === m.dossier_id); return d ? [versLigneCalibrage(d, m.prevu_at, nomC(m.contact_id), !!m.rapport_at)] : [] })
    }
    // 09/12/2026 (SQL 143) : rendez-vous de principe notés par la saisie, visibles aussi dans l'agenda du CRM (ignorés tant que le SQL n'est pas collé)
    const rp = await supabase.from('dossiers').select('id,numero,client_prenom,client_nom,client_telephone,marque,modele,rdv_principe_at').not('rdv_principe_at', 'is', null)
      .gte('rdv_principe_at', `${duIso}T00:00:00`).lte('rdv_principe_at', `${auIso}T23:59:59`).then((r) => r, () => ({ data: null }))
    const principes: RappelAgenda[] = ((rp.data ?? []) as { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; marque: string | null; modele: string | null; rdv_principe_at: string }[])
      .map((x) => ({ id: `p-${x.id}`, type: 'principe', quand: x.rdv_principe_at, nom: [x.client_prenom, x.client_nom].filter(Boolean).join(' ') || x.numero || 'Client', telephone: x.client_telephone, detail: [x.numero, [x.marque, x.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · '), dossier_id: x.id }))
    setRappels(principes.length ? principes : null)
    if (error) setErr('Agenda indisponible : ' + error.message.replace(/^.*?: /, '')); else { setErr(''); setLignes([...((data ?? []) as Ligne[]), ...suspendues, ...calibrages]) }
  }, [duIso, auIso, source])
  useEffect(() => { void charger(); const t = setInterval(() => { if (!document.hidden) void charger() }, 15_000); return () => clearInterval(t) }, [charger])

  // « agendas » (techniciens) : ceux connus + ceux qui ont un rendez-vous dans la période
  const nomTech = (cle: string) => (cle === RAP ? (source ? 'Rappels et RDV de principe' : 'Rendez-vous de principe') : cle === CAL ? 'Calibrages' : cle === SANS_TECH ? 'Non affecté' : noms[cle] ?? profils.find((p) => p.id === cle)?.nom ?? 'Technicien')
  // 07/12/2026 (saisie) : les rappels téléphoniques sont DANS l'agenda, comme les poses
  const tout = useMemo(() => {
    const t = [...(lignes ?? []), ...(rappels ?? []).map(versLigneRappel)]
    if (!glisse?.bouge) return t
    // pendant un glisser-déposer : le bloc suit le doigt / la souris (jour et heure, par pas de 15 min)
    return t.map((l) => { if (l.id !== glisse.id || !l.rappel) return l; const deb = minutesDe(l.heure_intervention) ?? 0, fin = minutesDe(l.heure_fin_intervention) ?? deb + 20, d = glisse.debut
      return { ...l, date_intervention: glisse.jour, heure_intervention: `${pad2(Math.floor(d / 60))}:${pad2(d % 60)}:00`, heure_fin_intervention: `${pad2(Math.floor((d + fin - deb) / 60))}:${pad2((d + fin - deb) % 60)}:00` } })
  }, [lignes, rappels, glisse])
  const agendas = useMemo(() => {
    // 02/12/2026 : les techniciens de l'équipe (fiches Équipe) toujours listés ; les anciens comptes seulement s'ils ont un rendez-vous
    const cles = new Set<string>([...Object.keys(noms), ...tout.map(techDe)])
    return [...cles].map((c) => ({ cle: c, nom: nomTech(c), n: tout.filter((l) => techDe(l) === c && !l.suspendue).length }))
      .sort((a, b) => (a.cle === RAP ? -1 : b.cle === RAP ? 1 : a.cle === SANS_TECH ? 1 : b.cle === SANS_TECH ? -1 : b.n - a.n || a.nom.localeCompare(b.nom)))
  }, [profils, tout, noms]) // eslint-disable-line react-hooks/exhaustive-deps
  const vues = useMemo(() => tout.filter((l) => !caches.has(techDe(l)) && (l.rappel ? true : (!zone || depDe(l) === zone) && (!statut || l.statut === statut))), [tout, caches, zone, statut])
  const duJour = (d: Date) => vues.filter((l) => l.date_intervention?.slice(0, 10) === isoDate(d))
  const total = vues.filter((l) => !l.suspendue && !l.calibrage && !l.rappel && l.heure_intervention).length
  const nRappels = vues.filter((l) => l.rappel && l.rappel.type !== 'principe' && (l.date_intervention ?? '') >= duIso && (l.date_intervention ?? '') <= auIso).length
  const nPrincipes = vues.filter((l) => l.rappel?.type === 'principe' && (l.date_intervention ?? '') >= duIso && (l.date_intervention ?? '') <= auIso).length
  const clicDirect = (l: Ligne) => (l.rappel ? (l.rappel.type !== 'lead' && l.rappel.dossier_id ? ouvrir(l.rappel.dossier_id) : source?.leads?.()) : ouvrir(l.id))
  // 12/12/2026 : dans la saisie, un clic ouvre d'abord la fiche rapide (comme Google Agenda) ; le CRM garde l'ouverture directe
  const clic = (l: Ligne) => (source ? setApercu(l) : clicDirect(l))
  const deplacable = (l: Ligne) => !!(source?.deplacer && l.rappel && !(l.rappel.type === 'lead' && !l.rappel.lead_id))
  const ouvrirDepl = (r: RappelAgenda, quand?: Date) => setDepl({ r, v: versLocalA(quand ?? new Date(r.quand)), prevenir: false, busy: false, err: '' })
  async function validerDepl() {
    if (!depl || !source?.deplacer) return
    const d = new Date(depl.v)
    if (!depl.v || Number.isNaN(d.getTime()) || d.getTime() < Date.now() - 60_000) { setDepl({ ...depl, err: 'Choisissez une date et une heure à venir.' }); return }
    setDepl({ ...depl, busy: true, err: '' })
    try { await source.deplacer(depl.r, d, depl.prevenir); setDepl(null); setApercu(null); setGlisse(null); await charger() }
    catch (e) { setDepl({ ...depl, busy: false, err: (e as Error).message || 'Déplacement impossible.' }) }
  }
  async function supprimer(r: RappelAgenda) {
    if (!source?.supprimer) return
    try { await source.supprimer(r); setApercu(null); await charger() } catch (e) { setErr((e as Error).message || 'Suppression impossible.') }
  }
  // glisser-déposer d'un rappel / rendez-vous de principe dans la grille (souris ou doigt), par pas de 15 minutes
  const debutGlisse = (e: React.PointerEvent, l: Ligne & { debut: number }) => {
    if (!deplacable(l) || e.button !== 0) return
    glisseRef.current = { id: l.id, y0: e.clientY, x0: e.clientX, debut0: l.debut, jour0: l.date_intervention!.slice(0, 10), l }
    ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  }
  const bougeGlisse = (e: React.PointerEvent) => {
    const g = glisseRef.current; if (!g) return
    const dy = e.clientY - g.y0, dx = e.clientX - g.x0
    if (!glisse?.bouge && Math.abs(dy) < 6 && Math.abs(dx) < 6) return
    const col = document.elementsFromPoint(e.clientX, e.clientY).find((x) => (x as HTMLElement).dataset?.jour) as HTMLElement | undefined
    const debut = Math.min(H_FIN * 60 - 15, Math.max(H_DEB * 60, Math.round((g.debut0 + (dy / PX_H) * 60) / 15) * 15))
    setGlisse({ id: g.id, jour: col?.dataset.jour ?? g.jour0, debut, bouge: true })
  }
  const finGlisse = (e: React.PointerEvent) => {
    const g = glisseRef.current; glisseRef.current = null; if (!g) return
    if (!glisse?.bouge) { setGlisse(null); clic(g.l); return }
    const [y, m, j] = glisse.jour.split('-').map(Number)
    const quand = new Date(y!, m! - 1, j!, Math.floor(glisse.debut / 60), glisse.debut % 60)
    ;(e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId)
    if (quand.getTime() === new Date(g.l.rappel!.quand).getTime()) { setGlisse(null); return }
    ouvrirDepl(g.l.rappel!, quand)
  }
  // clic dans une case vide de la grille → nouveau rendez-vous à ce jour et cette heure (par quart d'heure)
  const clicGrille = (e: React.MouseEvent<HTMLDivElement>, d: Date) => {
    if (!source?.creer || e.target !== e.currentTarget) return
    const y = e.clientY - e.currentTarget.getBoundingClientRect().top
    const m = Math.min(H_FIN * 60 - 15, Math.max(H_DEB * 60, Math.floor((H_DEB * 60 + (y / PX_H) * 60) / 15) * 15))
    source.creer(new Date(d.getFullYear(), d.getMonth(), d.getDate(), Math.floor(m / 60), m % 60))
  }
  const sansHeure = vues.filter((l) => !l.heure_intervention).length

  const aller = (sens: -1 | 1) => setAncre((a) => (vue === 'jour' ? ajoute(a, sens) : vue === 'semaine' ? ajoute(a, 7 * sens) : vue === 'planning' ? ajoute(a, 14 * sens) : new Date(a.getFullYear(), a.getMonth() + sens, 1)))
  const aujourdhui = () => { const t = new Date(); setAncre(new Date(t.getFullYear(), t.getMonth(), t.getDate())) }
  const ouvrirJour = (d: Date) => { setAncre(d); setVue('jour') }

  // grille : défile jusqu'à l'heure actuelle (ou 8 h) à l'ouverture
  const grille = useRef<HTMLDivElement>(null)
  useEffect(() => { const g = grille.current; if (!g) return; const m = maintenant.getHours() * 60 + maintenant.getMinutes(); g.scrollTop = Math.max(0, ((Math.min(Math.max(m, 8 * 60), 18 * 60) - H_DEB * 60) / 60) * PX_H - 80) }, [vue, mode]) // eslint-disable-line react-hooks/exhaustive-deps

  // 12/12/2026 : raccourcis clavier de Google Agenda (saisie) : T aujourd'hui, J/N suivant, K/P précédent, D ou J… vues, C créer, Échap fermer
  const clavier = useRef<(e: KeyboardEvent) => void>(() => undefined)
  clavier.current = (e: KeyboardEvent) => {
    if (!source || e.metaKey || e.ctrlKey || e.altKey) return
    const t = e.target as HTMLElement | null
    if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName))) return
    if (e.key === 'Escape') { setApercu(null); return }
    if (apercu || depl || document.querySelector('[aria-modal="true"]')) return
    const k = e.key.toLowerCase()
    if (k === 't') aujourdhui(); else if (k === 'n' || k === 'arrowright') aller(1); else if (k === 'p' || k === 'arrowleft') aller(-1)
    else if (k === 'd' || k === 'j') { setMode('agenda'); setVue('jour') } else if (k === 'w' || k === 's') { setMode('agenda'); setVue('semaine') } else if (k === 'm') { setMode('agenda'); setVue('mois') } else if (k === 'a') { setMode('agenda'); setVue('planning') }
    else if (k === 'c' && source.creer) source.creer()
    else return
    e.preventDefault()
  }
  useEffect(() => { const f = (e: KeyboardEvent) => clavier.current(e); window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f) }, [])

  const bloc = (l: Ligne & { col: number; cols: number; debut: number; fin: number }) => {
    const c = couleurDe(techDe(l)), envoye = !!l.sent_to_tech_at || !!l.tech_contact_id
    const haut = ((Math.max(l.debut, H_DEB * 60) - H_DEB * 60) / 60) * PX_H
    const h = Math.max(22, ((Math.min(l.fin, H_FIN * 60) - Math.max(l.debut, H_DEB * 60)) / 60) * PX_H - 2)
    const court = h < 40
    if (l.rappel) {
      const r = l.rappel, passe = new Date(r.quand) < maintenant
      const poignee = deplacable(l) ? { onPointerDown: (e: React.PointerEvent) => debutGlisse(e, l), onPointerMove: bougeGlisse, onPointerUp: finGlisse, onPointerCancel: () => { glisseRef.current = null; setGlisse(null) }, onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); clic(l) } } } : { onClick: () => clic(l) }
      const enGlisse = glisse?.bouge && glisse.id === l.id ? ' glisse' : '', dep = deplacable(l) ? ' deplacable' : ''
      if (r.type === 'principe') return (   // 09/12/2026 (SQL 143) : rendez-vous de principe (interne, pas envoyé au technicien)
        <button type="button" key={`p-${l.id}`} className={`gc-ev principe${dep}${enGlisse}`} style={{ top: haut, height: Math.max(h, 24), left: `calc(${(l.col / l.cols) * 100}% + 1px)`, width: `calc(${100 / l.cols}% - 3px)` }}
          title={`🤝 Rendez-vous de principe ${hFr(l.debut)} · ${r.nom}${r.detail ? `\n${r.detail}` : ''}\nPas encore confirmé au technicien`} {...poignee}>
          <b>🤝 Rendez-vous de principe</b><span>{hFr(l.debut)} · {r.nom}</span>
        </button>
      )
      return (
        <button type="button" key={`p-${l.id}`} className={`gc-ev rappel${passe ? ' passe' : ''} court${dep}${enGlisse}`} style={{ top: haut, height: Math.max(h, 24), left: `calc(${(l.col / l.cols) * 100}% + 1px)`, width: `calc(${100 / l.cols}% - 3px)`, ['--c' as string]: c }}
          title={`📞 Rappel ${hFr(l.debut)} · ${r.nom}${r.telephone ? ` · ${r.telephone}` : ''}${r.detail ? `\n${r.detail}` : ''}`} {...poignee}>
          <b>📞 {hFr(l.debut)} {r.nom}</b>{!court && <span>{r.type === 'lead' ? 'Lead à rappeler' : 'Rappel client'}</span>}
        </button>)
    }
    return (
      <button type="button" key={`${l.calibrage ? 'c' : l.suspendue ? 's' : 'r'}-${l.id}`} className={`gc-ev${l.suspendue ? ' susp' : ''}${l.calibrage ? ' calib' : ''}${!envoye && !l.suspendue && !l.calibrage ? ' attente' : ''}${court ? ' court' : ''}`}
        style={{ top: haut, height: h, left: `calc(${(l.col / l.cols) * 100}% + 1px)`, width: `calc(${100 / l.cols}% - 3px)`, ['--c' as string]: c }}
        title={`${hFr(l.debut)} – ${hFr(l.fin)} · ${nomClient(l)}${l.rdv_commune ? ` · ${l.rdv_commune}` : ''} · ${nomTech(techDe(l))}${l.suspendue ? `\n${l.suspendue}` : ''}`}
        onClick={() => clic(l)}>
        <b>{l.suspendue ? '⏸ ' : l.calibrage ? '🎯 Calibrage · ' : ''}{nomClient(l)}</b>
        <span>{hFr(l.debut)}{court ? '' : ` – ${hFr(l.fin)}`}{l.rdv_commune ? `, ${l.rdv_commune}` : ''}</span>
        {!court && <span className="gc-ev-t">{l.suspendue ?? (l.calibrage ? `${l.calibrage}${l.plaque ? ` · ${l.plaque}` : ''}` : null) ?? `${[l.marque, l.modele].filter(Boolean).join(' ')}${l.prix_partenaire != null ? ` · ${l.prix_partenaire} €` : ''}${!envoye ? ' · pas encore envoyé' : ''}`}</span>}
      </button>)
  }
  const colonnesJours = vue === 'jour' ? [ancre] : Array.from({ length: 7 }, (_, i) => ajoute(lundiDe(ancre), i))
  const heures = Array.from({ length: H_FIN - H_DEB }, (_, i) => H_DEB + i)
  const mNow = maintenant.getHours() * 60 + maintenant.getMinutes()

  // mini-calendrier de la barre latérale
  const [moisMini, setMoisMini] = useState(() => new Date(ancre.getFullYear(), ancre.getMonth(), 1))
  useEffect(() => { setMoisMini(new Date(ancre.getFullYear(), ancre.getMonth(), 1)) }, [ancre])
  const joursMini = Array.from({ length: 42 }, (_, i) => ajoute(lundiDe(moisMini), i))
  const dansVue = (d: Date) => d >= du && d <= au

  return (
    <div className="page agenda gc">
      <div className="gc-barre">
        <button type="button" className="gc-ico" aria-label="Afficher ou masquer le menu" onClick={() => setLateral(!lateral)}>☰</button>
        <h1 className="gc-logo">Agenda</h1>
        <button type="button" className="gc-auj" onClick={aujourdhui}>Aujourd’hui</button>
        <button type="button" className="gc-ico" aria-label="Précédent" onClick={() => aller(-1)}>‹</button>
        <button type="button" className="gc-ico" aria-label="Suivant" onClick={() => aller(1)}>›</button>
        <h2 className="gc-titre">{mode === 'tournees' ? 'Tournées' : titreVue(vue, ancre)}</h2>
        <div className="gc-vues" role="tablist" aria-label="Vue">
          {(source ? ['jour', 'semaine', 'mois', 'planning'] as const : ['jour', 'semaine', 'mois'] as const).map((v) => <button type="button" role="tab" key={v} aria-selected={mode === 'agenda' && vue === v} className={mode === 'agenda' && vue === v ? 'on' : ''} title={`Raccourci : ${v === 'jour' ? 'J' : v === 'semaine' ? 'S' : v === 'mois' ? 'M' : 'A'}`} onClick={() => { setMode('agenda'); setVue(v) }}>{v === 'jour' ? 'Jour' : v === 'semaine' ? 'Semaine' : v === 'mois' ? 'Mois' : 'Planning'}</button>)}
          {!source && <button type="button" role="tab" aria-selected={mode === 'tournees'} className={mode === 'tournees' ? 'on' : ''} onClick={() => { setMode('tournees'); if (vue === 'mois') setVue('semaine') }}>Carte</button>}
        </div>
      </div>

      <div className={`gc-corps${lateral ? '' : ' sans-lat'}`}>
        {lateral && <aside className="gc-lat">
          {source?.creer && <button type="button" className="gc-creer" title="Raccourci : C" onClick={() => source.creer!()}><span aria-hidden="true">＋</span> Créer</button>}
          <div className="gc-mini">
            <div className="gc-mini-t"><b>{moisMini.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' })}</b>
              <span><button type="button" aria-label="Mois précédent" onClick={() => setMoisMini(new Date(moisMini.getFullYear(), moisMini.getMonth() - 1, 1))}>‹</button><button type="button" aria-label="Mois suivant" onClick={() => setMoisMini(new Date(moisMini.getFullYear(), moisMini.getMonth() + 1, 1))}>›</button></span></div>
            <div className="gc-mini-g">
              {['L', 'M', 'M', 'J', 'V', 'S', 'D'].map((j, i) => <span key={i} className="gc-mini-j">{j}</span>)}
              {joursMini.map((d) => <button type="button" key={d.toISOString()} onClick={() => { setAncre(d); if (vue === 'mois') setVue('semaine') }}
                className={`${d.getMonth() !== moisMini.getMonth() ? 'hors' : ''}${memeJour(d, maintenant) ? ' auj' : ''}${memeJour(d, ancre) ? ' sel' : ''}${vue !== 'mois' && dansVue(d) ? ' vue' : ''}`}>{d.getDate()}</button>)}
            </div>
          </div>
          <div className="gc-agendas">
            <div className="gc-lat-t">Agendas</div>
            {agendas.map((a) => <label key={a.cle} className="gc-cal"><input type="checkbox" checked={!caches.has(a.cle)} onChange={() => setCaches((s) => { const n = new Set(s); if (n.has(a.cle)) n.delete(a.cle); else n.add(a.cle); return n })} style={{ ['--c' as string]: couleurDe(a.cle) }} /><span>{a.nom}</span>{a.n > 0 && <small>{a.n}</small>}</label>)}
            {agendas.length > 1 && <button type="button" className="gc-lien" onClick={() => setCaches(caches.size ? new Set() : new Set(agendas.map((a) => a.cle)))}>{caches.size ? 'Tout afficher' : 'Tout masquer'}</button>}
          </div>
          <div className="gc-filtres">
            <label>Zone<select value={zone} onChange={(e) => setZone(e.target.value)}><option value="">Toute l’Île-de-France</option>{DEPS_IDF.map((d) => <option key={d.dep} value={d.dep}>{d.dep} · {d.nom}</option>)}</select></label>
            <label>Statut<select value={statut} onChange={(e) => setStatut(e.target.value)}><option value="">Tous</option>{STATUTS_DOSSIER.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
          </div>
          <p className="gc-resume"><b>{total}</b> rendez-vous{sansHeure > 0 ? ` · ${sansHeure} sans heure` : ''}{rappels && (source || nRappels > 0) ? <> · <b>{nRappels}</b> rappel{nRappels > 1 ? 's' : ''}</> : null}{nPrincipes > 0 ? <> · <b>{nPrincipes}</b> rendez-vous de principe</> : null}</p>
        </aside>}

        <div className="gc-main">
          {err && <p className="error" role="alert">{err}</p>}
          {lignes === null && !err && <p className="muted gc-charge">Chargement de l’agenda…</p>}

          {mode === 'tournees' && <Tournees lignes={duJour(ancre).filter((l) => !l.suspendue && !l.calibrage && !l.rappel && l.heure_intervention) as never} profils={profils} couleur={Object.fromEntries(profils.map((p) => [p.id, couleurDe(p.id)]))} jour={isoDate(ancre)} />}

          {mode === 'agenda' && (vue === 'jour' || vue === 'semaine') && <>
            {vue === 'jour' && duJour(ancre).some((l) => l.heure_intervention && !l.suspendue && !l.rappel) && <button type="button" className="gc-trajets" onClick={() => setTrajets(true)}>🚗 Trajets de la journée</button>}
            <div className="gc-grille" ref={grille} style={{ ['--n' as string]: colonnesJours.length }}>
              <div className="gc-tete">
                <div className="gc-gout" />
                {colonnesJours.map((d, i) => { const n = duJour(d).filter((l) => !l.heure_intervention).length, nr = duJour(d).filter((l) => l.rappel && l.rappel.type !== 'principe').length; return (
                  <button type="button" key={i} className={`gc-jt${memeJour(d, maintenant) ? ' auj' : ''}`} onClick={() => ouvrirJour(d)} title="Voir la journée">
                    <span>{JOURS_COURTS[(d.getDay() + 6) % 7]}</span><b>{d.getDate()}</b>{n > 0 && <small>{n} sans heure</small>}{nr > 0 && <small className="gc-jt-rp">📞 {nr} rappel{nr > 1 ? 's' : ''}</small>}
                  </button>) })}
              </div>
              <div className="gc-heures">
                <div className="gc-gout">{heures.map((h) => <span key={h} style={{ top: (h - H_DEB) * PX_H }}>{h === H_DEB ? '' : `${h}:00`}</span>)}</div>
                {colonnesJours.map((d, i) => {
                  const evs = disposer(duJour(d).filter((l) => l.heure_intervention).map((l) => { const deb = minutesDe(l.heure_intervention)!; const f = minutesDe(l.heure_fin_intervention); return { ...l, debut: deb, fin: f && f > deb ? f : deb + DUREE_DEFAUT } }))
                  return (
                    <div key={i} data-jour={isoDate(d)} className={`gc-col${memeJour(d, maintenant) ? ' auj' : ''}${source?.creer ? ' creable' : ''}`} style={{ height: (H_FIN - H_DEB) * PX_H }} onClick={(e) => clicGrille(e, d)}>
                      {heures.map((h) => <i key={h} style={{ top: (h - H_DEB) * PX_H }} />)}
                      {evs.map(bloc)}
                      {memeJour(d, maintenant) && mNow >= H_DEB * 60 && mNow <= H_FIN * 60 && <div className="gc-now" style={{ top: ((mNow - H_DEB * 60) / 60) * PX_H }} />}
                    </div>)
                })}
              </div>
            </div>
          </>}

          {mode === 'agenda' && vue === 'mois' && <div className="gc-mois">
            {JOURS_COURTS.map((j) => <div key={j} className="gc-mois-j">{j}</div>)}
            {Array.from({ length: 42 }, (_, i) => ajoute(du, i)).map((d) => {
              const evs = duJour(d).sort((a, b) => (a.heure_intervention ?? '99').localeCompare(b.heure_intervention ?? '99'))
              return (
                <div key={d.toISOString()} className={`gc-case${d.getMonth() !== ancre.getMonth() ? ' hors' : ''}`}>
                  <button type="button" className={`gc-case-n${memeJour(d, maintenant) ? ' auj' : ''}`} onClick={() => ouvrirJour(d)}>{d.getDate() === 1 ? d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }) : d.getDate()}</button>
                  {evs.slice(0, 3).map((l) => <button type="button" key={`${l.rappel ? 'p' : l.calibrage ? 'c' : l.suspendue ? 's' : 'r'}-${l.id}`} className={`gc-puce${l.suspendue ? ' susp' : ''}${l.rappel ? ' rappel' : ''}`} style={{ ['--c' as string]: couleurDe(techDe(l)) }} onClick={() => clic(l)} title={l.suspendue ?? nomClient(l)}>
                    <i />{l.heure_intervention ? <em>{hFr(minutesDe(l.heure_intervention)!)}</em> : null}{l.suspendue ? '⏸ ' : l.calibrage ? '🎯 ' : l.rappel ? '📞 ' : ''}{nomClient(l)}</button>)}
                  {evs.length > 3 && <button type="button" className="gc-plus" onClick={() => ouvrirJour(d)}>{evs.length - 3} de plus</button>}
                </div>)
            })}
          </div>}
          {mode === 'agenda' && vue === 'planning' && <div className="gc-planning">
            {Array.from({ length: 14 }, (_, i) => ajoute(ancre, i)).map((d) => {
              const evs = duJour(d).sort((a, b) => (a.heure_intervention ?? '99').localeCompare(b.heure_intervention ?? '99'))
              if (!evs.length && !memeJour(d, maintenant)) return null
              return (
                <div key={d.toISOString()} className={`gc-pl-jour${memeJour(d, maintenant) ? ' auj' : ''}`}>
                  <button type="button" className="gc-pl-date" onClick={() => ouvrirJour(d)}><b>{d.getDate()}</b><span>{d.toLocaleDateString('fr-FR', { month: 'short', weekday: 'short' })}</span></button>
                  <div className="gc-pl-liste">
                    {!evs.length && <p className="muted small">Rien de prévu aujourd’hui.</p>}
                    {evs.map((l) => { const deb = minutesDe(l.heure_intervention), f = minutesDe(l.heure_fin_intervention); return (
                      <button type="button" key={`${l.rappel ? 'p' : l.calibrage ? 'c' : l.suspendue ? 's' : 'r'}-${l.id}`} className="gc-pl-ev" onClick={() => clic(l)}>
                        <i style={{ ['--c' as string]: l.rappel?.type === 'principe' ? '#0B8043' : couleurDe(techDe(l)) }} />
                        <span className="gc-pl-h">{deb == null ? 'Sans heure' : `${hFr(deb)}${f && !l.rappel ? ` – ${hFr(f)}` : ''}`}</span>
                        <span className="gc-pl-t"><b>{l.rappel ? (l.rappel.type === 'principe' ? '🤝 ' : '📞 ') : l.suspendue ? '⏸ ' : l.calibrage ? '🎯 ' : ''}{nomClient(l)}</b>
                          <small>{l.rappel ? (l.rappel.type === 'principe' ? 'Rendez-vous de principe' : l.rappel.type === 'lead' ? 'Lead à rappeler' : 'Rappel client') : l.calibrage ? `Calibrage · ${l.calibrage}` : [nomTech(techDe(l)), l.rdv_commune].filter(Boolean).join(' · ')}</small></span>
                      </button>) })}
                  </div>
                </div>)
            })}
          </div>}
          {mode === 'agenda' && rappels && rappels.some((r) => r.type !== 'principe' && new Date(r.quand) < du) && <RappelsAFaire rappels={rappels.filter((r) => r.type !== 'principe' && new Date(r.quand) < du)} du={du} maintenant={maintenant} onDossier={ouvrir} onLead={source?.leads} />}
        </div>
      </div>
      {apercu && <Apercu l={apercu} tech={nomTech(techDe(apercu))} couleur={apercu.rappel?.type === 'principe' ? '#0B8043' : couleurDe(techDe(apercu))} onFermer={() => setApercu(null)}
        onOuvrir={() => { setApercu(null); clicDirect(apercu) }}
        onDeplacer={deplacable(apercu) ? () => ouvrirDepl(apercu.rappel!) : undefined}
        onSupprimer={source?.supprimer && apercu.rappel && apercu.rappel.type !== 'lead' ? () => void supprimer(apercu.rappel!) : undefined} />}
      {depl && <div className="ld-rp-fond" role="presentation" onClick={() => { if (!depl.busy) { setDepl(null); setGlisse(null) } }}>
        <div className="ld-rp" role="dialog" aria-modal="true" aria-label="Déplacer" onClick={(e) => e.stopPropagation()}>
          <h3>{depl.r.type === 'principe' ? '🤝 Déplacer le rendez-vous de principe' : '📞 Déplacer le rappel'}</h3>
          <p className="muted">{depl.r.nom} · prévu {new Date(depl.r.quand).toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}</p>
          <label className="ld-rp-champ">Nouvelle date et heure<DateHeureChamp value={depl.v} step={300} onChange={(v) => setDepl({ ...depl, v: v })} /></label>
          {depl.r.type !== 'principe' && <PrevenirClient valeur={depl.prevenir} onChange={(v) => setDepl({ ...depl, prevenir: v })} disabled={depl.busy} lead={depl.r.type === 'lead'} />}
          {depl.err && <p className="error" role="alert">{depl.err}</p>}
          <div className="ld-rp-act"><button type="button" className="btn ghost" disabled={depl.busy} onClick={() => { setDepl(null); setGlisse(null) }}>Annuler</button>
            <button type="button" className="btn primary" disabled={depl.busy} onClick={() => void validerDepl()}>{depl.busy ? 'Enregistrement…' : 'Déplacer'}</button></div>
        </div>
      </div>}
      {trajets && <JourTrajets titre={titreVue('jour', ancre)} rdvs={duJour(ancre).filter((l) => l.heure_intervention && !l.suspendue && !l.calibrage && !l.rappel).map((l) => ({ ...l, tech: nomTech(techDe(l)) }))} onFermer={() => setTrajets(false)} onOuvrir={source ? source.ouvrir : undefined} />}
    </div>)
}

/** Sous l'agenda (02/12/2026) : « Rappels à faire », comme la vue Planning de Google Agenda : en retard d'abord, puis jour par jour */
function RappelsAFaire({ rappels, du, maintenant, onDossier, onLead }: { rappels: RappelAgenda[]; du: Date; maintenant: Date; onDossier: (id: string) => void; onLead?: () => void }) {
  const retard = rappels.filter((r) => new Date(r.quand) < maintenant && !memeJour(new Date(r.quand), maintenant) && new Date(r.quand) < du)
  const reste = rappels.filter((r) => !retard.includes(r))
  const jours = new Map<string, RappelAgenda[]>()
  for (const r of reste) { const d = new Date(r.quand), k = isoDate(new Date(d.getFullYear(), d.getMonth(), d.getDate())); jours.set(k, [...(jours.get(k) ?? []), r]) }
  const ligne = (r: RappelAgenda) => {
    const d = new Date(r.quand), passe = d < maintenant
    return (
      <div key={r.id} className={`gc-rp${passe ? ' passe' : ''}`} role="button" tabIndex={0} onClick={() => (r.type === 'dossier' && r.dossier_id ? onDossier(r.dossier_id) : onLead?.())}>
        <span className="gc-rp-h">{hFr(d.getHours() * 60 + d.getMinutes())}</span>
        <i className={`gc-rp-pt ${r.type}`} />
        <span className="gc-rp-n"><b>{r.nom}</b><small>{r.type === 'lead' ? 'Lead à rappeler' : 'Rappel client'}{r.detail ? ` · ${r.detail}` : ''}</small></span>
        {passe && <span className="gc-rp-retard">en retard</span>}
        {r.telephone && <a className="gc-rp-tel" href={`tel:${r.telephone.replace(/\s/g, '')}`} onClick={(e) => e.stopPropagation()}>📞 Appeler</a>}
      </div>)
  }
  return (
    <section className="gc-rappels" aria-label="Rappels à faire">
      <h2>📞 Rappels en retard <small>{rappels.length ? `${rappels.length}` : ''}</small></h2>
      {rappels.length === 0 && <p className="gc-rp-vide">Aucun rappel sur cette période. Passez un lead en « À rappeler » pour le voir ici.</p>}
      {retard.length > 0 && <div className="gc-rp-jour retard"><div className="gc-rp-date"><b>!</b><span>En retard</span></div><div className="gc-rp-liste">{retard.map(ligne)}</div></div>}
      {[...jours.entries()].map(([k, l]) => { const d = new Date(`${k}T12:00:00`); return (
        <div key={k} className={`gc-rp-jour${memeJour(d, maintenant) ? ' auj' : ''}`}>
          <div className="gc-rp-date"><b>{d.getDate()}</b><span>{d.toLocaleDateString('fr-FR', { month: 'short', weekday: 'short' })}</span></div>
          <div className="gc-rp-liste">{l.map(ligne)}</div>
        </div>) })}
    </section>)
}

/** 12/12/2026 : fiche rapide d'un événement, comme la carte qui s'ouvre au clic dans Google Agenda */
function Apercu({ l, tech, couleur, onFermer, onOuvrir, onDeplacer, onSupprimer }: { l: Ligne; tech: string; couleur: string; onFermer: () => void; onOuvrir: () => void; onDeplacer?: () => void; onSupprimer?: () => void }) {
  const r = l.rappel
  const [confirmer, setConfirmer] = useState(false)
  const deb = minutesDe(l.heure_intervention), fin = minutesDe(l.heure_fin_intervention)
  const jour = l.date_intervention ? new Date(`${l.date_intervention.slice(0, 10)}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : ''
  const titre = r ? (r.type === 'principe' ? 'Rendez-vous de principe' : r.type === 'lead' ? 'Lead à rappeler' : 'Rappel client') : l.calibrage ? 'Calibrage' : l.suspendue ? 'Pose suspendue' : 'Pose'
  const tel = r?.telephone ?? null
  return (
    <div className="ld-rp-fond" role="presentation" onClick={onFermer}>
      <div className="gc-apercu" role="dialog" aria-modal="true" aria-label={titre} onClick={(e) => e.stopPropagation()}>
        <div className="gc-ap-barre">
          {onDeplacer && <button type="button" className="gc-ico" title="Déplacer" aria-label="Déplacer" onClick={onDeplacer}>✎</button>}
          {onSupprimer && <button type="button" className="gc-ico" title="Supprimer" aria-label="Supprimer" onClick={() => setConfirmer(true)}>🗑</button>}
          <button type="button" className="gc-ico" aria-label="Fermer" onClick={onFermer}>✕</button>
        </div>
        <div className="gc-ap-t"><i style={{ background: couleur }} /><div><h3>{r ? (r.type === 'principe' ? '🤝 ' : '📞 ') : ''}{nomClient(l)}</h3>
          <p>{jour}{deb != null ? ` · ${hFr(deb)}${fin && !r ? ` – ${hFr(fin)}` : ''}` : ' · sans heure'}</p></div></div>
        <ul className="gc-ap-l">
          <li><span aria-hidden="true">🏷</span>{titre}{!r && !l.calibrage ? ` · ${tech}` : ''}</li>
          {r?.detail && <li><span aria-hidden="true">📝</span>{r.detail}</li>}
          {!r && (l.rdv_commune || l.rdv_adresse) && <li><span aria-hidden="true">📍</span>{l.rdv_adresse || l.rdv_commune}</li>}
          {!r && (l.marque || l.plaque) && <li><span aria-hidden="true">🚗</span>{[l.marque, l.modele, l.plaque].filter(Boolean).join(' · ')}</li>}
          {l.suspendue && <li><span aria-hidden="true">⏸</span>{l.suspendue}</li>}
          {l.calibrage && <li><span aria-hidden="true">🎯</span>{l.calibrage}</li>}
        </ul>
        {confirmer ? <div className="gc-ap-act"><span>{r?.type === 'principe' ? 'Retirer ce rendez-vous de principe ?' : 'Supprimer ce rappel ?'}</span>
            <button type="button" className="btn ghost small" onClick={() => setConfirmer(false)}>Non</button><button type="button" className="btn primary small" onClick={onSupprimer}>Oui, supprimer</button></div>
          : <div className="gc-ap-act">
            {tel && <a className="btn small" href={`tel:${tel.replace(/\s/g, '')}`}>📞 Appeler</a>}
            <button type="button" className="btn primary small" onClick={onOuvrir}>{r?.type === 'lead' ? 'Voir les leads' : 'Ouvrir la fiche'}</button>
          </div>}
      </div>
    </div>)
}
