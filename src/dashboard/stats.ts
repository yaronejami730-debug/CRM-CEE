import type { Dossier } from '../dossiers/types'
import { ETAPES_BUREAU, etapeValide } from '../../supabase/functions/_shared/etapes'

// Tableau de bord en graphiques (15/12/2026) : tout est calculé ici, sur l'appareil, depuis les dossiers déjà chargés
// (même cache que la liste) et une seule lecture des leads. Aucune règle métier nouvelle : mêmes définitions que les statistiques.

export type Periode = 7 | 30 | 90
export const PERIODES: Periode[] = [7, 30, 90]

/** Lead lu pour le tableau de bord (leads.kind = 'client' seulement, jamais le recrutement) */
export interface LeadStat {
  source: string | null; created_at: string; demande_at: string | null; dossier_id: string | null
  telephone?: string | null; email?: string | null; contact_nom?: string | null
}
export const LEAD_COLONNES = 'source,created_at,demande_at,dossier_id,telephone,email,contact_nom'

const FINAL = ['Clos', 'Annulé', 'Payé']
const POSE_FAITE = ['Posé', 'Facturé', 'Payé', 'Clos']
const DAY = 86_400_000

/** Jour local AAAA-MM-JJ (le bureau est à Paris, l'appareil aussi) */
export const jourLocal = (x: Date | string) => { const d = typeof x === 'string' ? new Date(x) : x; return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }
const decale = (j: string, n: number) => { const d = new Date(`${j}T12:00:00`); d.setDate(d.getDate() + n); return jourLocal(d) }

/** Miroir de public.est_test (SQL 136) : le contact de test n'entre dans aucune statistique */
export function estTest(tel: string | null | undefined, email: string | null | undefined, nom: string | null | undefined): boolean {
  const t = (tel ?? '').replace(/\D/g, '')
  if (t.length >= 9 && t.slice(-9) === '783259157') return true
  const e = (email ?? '').toLowerCase()
  if (e && (e.includes('yaronejami') || /^test.*@/.test(e) || /@.*test/.test(e) || e.endsWith('.test'))) return true
  const n = (nom ?? '').trim().toLowerCase()
  return n === 'test' || n === 'tests' || n.startsWith('test ')
}

/** Miroir de public.plateforme_de (SQL 136) */
export type Plateforme = 'meta' | 'google' | 'site' | 'saisie' | 'autre'
export function plateformeDe(source: string | null | undefined): Plateforme {
  const s = (source ?? '').toLowerCase()
  if (/meta|facebook|instagram/.test(s)) return 'meta'
  if (s.includes('google')) return 'google'
  if (/landing|site/.test(s)) return 'site'
  if (s.includes('saisie')) return 'saisie'
  return 'autre'
}
export const NOM_PLATEFORME: Record<Plateforme, string> = { meta: 'Meta', google: 'Google', site: 'Site', saisie: 'Saisie manuelle', autre: 'Autre' }
export const COULEUR_PLATEFORME: Record<Plateforme, string> = { meta: '#1D58B5', google: '#4E8A2A', site: '#0B7482', saisie: '#6E3FD1', autre: '#A8A29E' }

/** Teinte de chaque étape dans le camembert : la même que les pastilles .etape.e-<clé> du CRM */
export const COULEUR_ETAPE_HEX: Record<string, string> = {
  nouveau: '#94A3B8', attente_documents: '#E8590C', attente_verif_rg: '#4E8A2A', chez_rg: '#6D28D9', complement: '#F59E0B', acceptation: '#1D4ED8',
  signature: '#0F766E', intervention: '#22A55B', intervention_planifiee: '#4F46E5', intervention_en_cours: '#EAB308', intervention_terminee: '#166534', attente_facturation: '#475569', termine_paye: '#047857',
}

/** Jour de la pose : fin déclarée par le technicien, sinon la date d'intervention d'un dossier déjà posé */
export function jourPose(d: Dossier): string | null {
  if (d.tech_done_at) return jourLocal(d.tech_done_at)
  if (POSE_FAITE.includes(d.statut) && d.date_intervention) return d.date_intervention.slice(0, 10)
  return null
}
const jourLead = (l: LeadStat) => jourLocal(l.demande_at ?? l.created_at)

export interface Tendance { actuel: number; avant: number; ecart: number; pct: number | null }
export const tendance = (actuel: number, avant: number): Tendance => ({ actuel, avant, ecart: actuel - avant, pct: avant > 0 ? Math.round(((actuel - avant) / avant) * 100) : null })

export interface JourSerie { jour: string; crees: number; poses: number; leads: number }
export interface Part { cle: string; nom: string; n: number; couleur: string; dossiers?: number }
export interface Tableau {
  du: string; au: string
  serie: JourSerie[]
  crees: Tendance; poses: Tendance; leads: Tendance
  leadsJour: Tendance
  semaine: Tendance
  enCours: number
  aEnvoyerRG: number
  etapes: Part[]
  provenance: Part[]
  assureurs: Part[]
  leadsVersDossier: number
}

const TEINTES_ASSUREURS = ['#4E8A2A', '#1D58B5', '#157A53', '#6E3FD1', '#0B7482', '#E8590C', '#A8A29E']

/** Tout le tableau de bord, pour la période choisie (les N derniers jours, aujourd'hui compris) et la même durée juste avant. */
export function calculerTableau(rows: Dossier[], leadsBruts: LeadStat[], jours: Periode, now = new Date()): Tableau {
  const au = jourLocal(now), du = decale(au, -(jours - 1)), duAvant = decale(du, -jours), auAvant = decale(du, -1)
  const dans = (j: string | null, a: string, b: string) => !!j && j >= a && j <= b
  const dossiers = rows.filter((d) => !estTest(d.client_telephone, d.client_email, d.client_nom))
  const leads = leadsBruts.filter((l) => !estTest(l.telephone, l.email, l.contact_nom))

  // Courbe jour par jour
  const idx = new Map<string, JourSerie>()
  const serie: JourSerie[] = []
  for (let j = du; j <= au; j = decale(j, 1)) { const x = { jour: j, crees: 0, poses: 0, leads: 0 }; serie.push(x); idx.set(j, x) }
  let creesAvant = 0, posesAvant = 0, leadsAvant = 0
  for (const d of dossiers) {
    const c = jourLocal(d.created_at), p = jourPose(d)
    const sc = idx.get(c); if (sc) sc.crees++; else if (dans(c, duAvant, auAvant)) creesAvant++
    if (p) { const sp = idx.get(p); if (sp) sp.poses++; else if (dans(p, duAvant, auAvant)) posesAvant++ }
  }
  const hier = decale(au, -1)
  let leadsAuj = 0, leadsHier = 0
  for (const l of leads) {
    const j = jourLead(l)
    const s = idx.get(j); if (s) s.leads++; else if (dans(j, duAvant, auAvant)) leadsAvant++
    if (j === au) leadsAuj++; else if (j === hier) leadsHier++
  }
  const somme = (k: 'crees' | 'poses' | 'leads') => serie.reduce((n, x) => n + x[k], 0)

  // Poses de la semaine (lundi → dimanche) d'après la date d'intervention, contre la semaine d'avant
  const lundi = decale(au, -((now.getDay() + 6) % 7)), dimanche = decale(lundi, 6)
  const rdv = (a: string, b: string) => dossiers.filter((d) => d.statut !== 'Annulé' && dans(d.date_intervention?.slice(0, 10) ?? null, a, b)).length

  // Dossiers en cours par étape du bureau (instantané, indépendant de la période)
  const actifs = dossiers.filter((d) => !FINAL.includes(d.statut))
  const parEtape = new Map<string, number>()
  actifs.forEach((d) => { const e = etapeValide(d.etape_bureau); parEtape.set(e, (parEtape.get(e) ?? 0) + 1) })
  const etapes = ETAPES_BUREAU.filter((e) => parEtape.get(e.cle)).map((e) => ({ cle: e.cle, nom: e.nom, n: parEtape.get(e.cle)!, couleur: COULEUR_ETAPE_HEX[e.cle] ?? '#A8A29E' }))

  // Provenance des leads de la période
  const pl = new Map<Plateforme, { n: number; dossiers: number }>()
  let versDossier = 0
  for (const l of leads) {
    if (!dans(jourLead(l), du, au)) continue
    const p = plateformeDe(l.source), x = pl.get(p) ?? { n: 0, dossiers: 0 }
    x.n++; if (l.dossier_id) { x.dossiers++; versDossier++ }
    pl.set(p, x)
  }
  const provenance = [...pl].map(([p, x]) => ({ cle: p, nom: NOM_PLATEFORME[p], n: x.n, dossiers: x.dossiers, couleur: COULEUR_PLATEFORME[p] })).sort((a, b) => b.n - a.n)

  // Assureurs des dossiers créés sur la période (même compagnie quelle que soit l'écriture : majuscules, espaces)
  const as = new Map<string, { noms: Map<string, number>; n: number }>()
  for (const d of dossiers) {
    if (!dans(jourLocal(d.created_at), du, au)) continue
    const brut = d.assureur?.trim().replace(/\s+/g, ' ') || 'Non renseigné', k = brut.toLowerCase()
    const x = as.get(k) ?? { noms: new Map(), n: 0 }
    x.n++; x.noms.set(brut, (x.noms.get(brut) ?? 0) + 1); as.set(k, x)
  }
  const tous = [...as.values()].map((x) => ({ nom: [...x.noms].sort((a, b) => b[1] - a[1])[0]![0], n: x.n })).sort((a, b) => b.n - a.n || a.nom.localeCompare(b.nom))
  const tete = tous.slice(0, 6), reste = tous.slice(6).reduce((n, x) => n + x.n, 0)
  const assureurs: Part[] = [...tete.map((x, i) => ({ cle: x.nom, nom: x.nom, n: x.n, couleur: TEINTES_ASSUREURS[i]! })), ...(reste ? [{ cle: '_autres', nom: `Autres (${tous.length - 6})`, n: reste, couleur: TEINTES_ASSUREURS[6]! }] : [])]

  return {
    du, au, serie,
    crees: tendance(somme('crees'), creesAvant), poses: tendance(somme('poses'), posesAvant), leads: tendance(somme('leads'), leadsAvant),
    leadsJour: tendance(leadsAuj, leadsHier),
    semaine: tendance(rdv(lundi, dimanche), rdv(decale(lundi, -7), decale(lundi, -1))),
    enCours: actifs.length,
    aEnvoyerRG: actifs.filter((d) => d.etape_bureau === 'attente_verif_rg').length,
    etapes, provenance, assureurs, leadsVersDossier: versDossier,
  }
}

export const DEPUIS_LEADS = (now = new Date()) => new Date(now.getTime() - 181 * DAY).toISOString()
