import { useMemo, useState } from 'react'
import GeoMap, { type GeoLine, type GeoPoint } from '../ui/GeoMap'
import type { Commune } from '../tarifs/communes'
import { calculerGrille, detailPrix, type Grille, type Partenaire, type TarifReglages } from '../tarifs/grille'
import { dureeA, hhmm } from '../tarifs/trajetHoraire'
import { TarifTechnicien } from '../vendor'
import type { Planning } from './planning'
import { isoDate, secteurDuJour, suggererJour, type Pt, type RdvPris, type Secteur, type Suggestion, type Travel } from './suggestions'
import SuggestionsRdv, { type Candidat } from './SuggestionsRdv'
import AdresseInput, { type AdresseChoisie } from './AdresseInput'
import { itineraire, traficDisponible } from '../tarifs/mapboxTrafic'

// Démonstration complète du planning, avec de FAUX techniciens et de FAUX clients, mais les VRAIES règles du moteur :
// zones desservies, horaires de chaque technicien, maximum par jour, secteur de la journée, détour minimal, prix de la grille (partenaires).
// Une quarantaine de demandes arrivent dans toutes les zones ; chacune est placée au meilleur endroit chez le bon technicien ; un technicien
// interne reçoit le rendez-vous directement, un partenaire reçoit une PROPOSITION sur son téléphone (accepter / refuser) — exactement le vrai parcours.
// Rien n'est enregistré : tout vit dans cet écran. Les trajets sont estimés par le moteur (pas d'appel Mapbox pour des centaines de trajets).

export interface FauxTech {
  id: string; nom: string; type: 'interne' | 'partenaire'; depot: Pt; ville: string; deps: string[]; planning: Planning; max: number
  prix_min: number; prix_max: number; carburant: string; conso: number; couleur: string; grille?: Grille | null
}
interface Demande { n: number; nom: string; adresse: string; commune: Commune; client: Pt; recue: string }
export type Etat = 'affecte' | 'en_attente' | 'accepte' | 'refuse' | 'non_place'
interface Placement { tech: FauxTech; s: Suggestion; secteur: Secteur; score: number; prix: number }
interface Rdv { d: Demande; p: Placement | null; etat: Etat; refus: { tech: string; motif: string }[]; alternatives: Placement[] }

const NOMS = ['Martin', 'Bernard', 'Dubois', 'Thomas', 'Robert', 'Richard', 'Petit', 'Durand', 'Leroy', 'Moreau', 'Simon', 'Laurent', 'Lefebvre', 'Michel', 'Garcia', 'David', 'Bertrand', 'Roux', 'Vincent', 'Fournier', 'Nguyen', 'Diallo', 'Cohen', 'Benali', 'Silva']
const PRENOMS = ['Camille', 'Lucas', 'Emma', 'Hugo', 'Léa', 'Nathan', 'Sarah', 'Louis', 'Inès', 'Yanis', 'Chloé', 'Adam', 'Manon', 'Rayan', 'Jade']
const RUES = ['rue de la République', 'avenue Jean Jaurès', 'rue Victor Hugo', 'boulevard Gambetta', 'rue Pasteur', 'avenue de la Gare', 'rue du Général Leclerc', 'allée des Tilleuls', 'rue des Écoles']
const MOTIFS = ['Déjà pris ce jour-là', 'Trop loin pour moi', 'Pas disponible à cette heure', 'Véhicule en panne']
const H = (h: number, m = 0) => h * 60 + m

/** Les faux techniciens : deux internes, deux partenaires, aux quatre coins de l'Île-de-France, avec des horaires et des zones différents. */
export function fauxTechs(base: Planning): FauxTech[] {
  const pl = (debut: number, fin: number, jours: number[]): Planning => ({ ...base, debutJour: debut, finJour: fin, joursOuvres: jours })
  return [
    { id: 'karim', nom: 'Karim Benali', type: 'interne', depot: { lat: 48.7904, lon: 2.4556 }, ville: 'Créteil', deps: ['75', '92', '93', '94'], planning: pl(H(8), H(18), [1, 2, 3, 4, 5, 6]), max: 5, prix_min: 70, prix_max: 70, carburant: 'gazole', conso: 7, couleur: '#1D58B5' },
    { id: 'warrior', nom: 'Warrior Glass (Florian)', type: 'partenaire', depot: { lat: 48.8049, lon: 2.1204 }, ville: 'Versailles', deps: ['78', '92', '91', '75'], planning: pl(H(7), H(16), [1, 2, 3, 4, 5]), max: 4, prix_min: 75, prix_max: 95, carburant: 'gazole', conso: 9, couleur: '#D9822B' },
    { id: 'lea', nom: 'Léa Morel', type: 'partenaire', depot: { lat: 49.0046, lon: 2.5169 }, ville: 'Roissy-en-France', deps: ['95', '93', '77', '75'], planning: pl(H(9), H(19), [1, 2, 3, 4, 5, 6]), max: 5, prix_min: 70, prix_max: 90, carburant: 'e10', conso: 8, couleur: '#7A3FA0' },
    { id: 'sofiane', nom: 'Sofiane Traoré', type: 'interne', depot: { lat: 48.6244, lon: 2.4432 }, ville: 'Évry-Courcouronnes', deps: ['91', '77', '94', '78'], planning: pl(H(8, 30), H(17, 30), [1, 2, 3, 4, 5]), max: 4, prix_min: 70, prix_max: 70, carburant: 'gazole', conso: 7, couleur: '#157A53' },
  ]
}

/** Trajet estimé par le moteur (pointes simulées) : assez fidèle pour une démonstration, et sans limite d'appels. */
const travelEstime: Travel = async (a, b, _date, departMin) => { const t = TarifTechnicien.estimerTrajet(a.lat, a.lon, b.lat, b.lon, { creneau: 'pointe' }); return dureeA(Math.round(departMin / 15) * 15 / 60, t.minFluide, t.minTrafic) }

function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 } }
const choisir = <T,>(l: T[], poids: (x: T) => number, r: () => number): T => { const tot = l.reduce((s, x) => s + poids(x), 0); let t = r() * tot; for (const x of l) { t -= poids(x); if (t <= 0) return x } return l[l.length - 1]! }
const eur = (n: number) => `${n.toFixed(0)} €`
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`)
const jourLong = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })
const jourCourt = (d: string) => new Date(`${d}T12:00`).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric' })
const jsem = (d: string) => new Date(`${d}T12:00`).getDay()
const ETAT_LABEL: Record<Etat, [string, string]> = { affecte: ['Affecté (interne)', 'green'], en_attente: ['Proposé · en attente', 'amber'], accepte: ['Accepté', 'green'], refuse: ['Refusé · à replacer', 'red'], non_place: ['Non placé', 'grey'] }

/** Les 3 prochains jours où au moins un technicien travaille, à partir de demain. */
function joursDemo(techs: FauxTech[]): string[] {
  const out: string[] = []
  for (let d = new Date(Date.now() + 86400_000); out.length < 3; d = new Date(d.getTime() + 86400_000)) if (techs.some((t) => t.planning.joursOuvres.includes(d.getDay()))) out.push(isoDate(d))
  return out
}
const rdvDe = (x: Rdv): RdvPris => ({ id: `d${x.d.n}`, label: `${x.d.nom} · ${x.d.commune.nom}`, lat: x.d.client.lat, lon: x.d.client.lon, debut: x.p!.s.debut, fin: x.p!.s.fin, dep: x.d.commune.dep })
/** Tournées en place : par technicien puis par jour (seuls les rendez-vous affectés, acceptés ou en attente occupent le planning). */
function tournees(rdvs: Rdv[], techs: FauxTech[]): Record<string, Record<string, RdvPris[]>> {
  const t: Record<string, Record<string, RdvPris[]>> = Object.fromEntries(techs.map((x) => [x.id, {}]))
  for (const x of rdvs) if (x.p && (x.etat === 'affecte' || x.etat === 'accepte' || x.etat === 'en_attente')) (t[x.p.tech.id]![x.p.s.date] ??= []).push(rdvDe(x))
  return t
}

/** LE cœur : place une demande chez le meilleur technicien, avec les vraies règles (zone, horaires, maximum, secteur du jour, détour, prix). */
async function placer(d: Demande, techs: FauxTech[], tour: Record<string, Record<string, RdvPris[]>>, jours: string[], pas: number, exclure: Set<string>): Promise<Placement[]> {
  const out: Placement[] = []
  for (const t of techs) {
    if (exclure.has(t.id) || !t.deps.includes(d.commune.dep)) continue   // zone non desservie ou technicien ayant refusé : jamais proposé
    for (const date of jours) {
      if (!t.planning.joursOuvres.includes(jsem(date))) continue
      const ses = tour[t.id]![date] ?? []
      const secteur = await secteurDuJour({ depot: t.depot, client: d.client, clientDep: d.commune.dep, sesRdvs: ses, collegues: techs.filter((o) => o !== t).map((o) => ({ rdvs: tour[o.id]![date] ?? [], max: o.max })), travel: (a, b) => travelEstime(a, b, date, 12 * 60) })
      if (secteur.etat === 'autre') continue   // trop loin par la route de sa journée : pas proposé (l'opérateur pourrait forcer à la main)
      const suggs = await suggererJour({ date, client: d.client, depot: t.depot, rdvs: ses, planning: t.planning, maxParJour: t.max, travel: travelEstime, minStart: t.planning.debutJour, maxStart: t.planning.finJour })
      const prix = t.type === 'interne' ? t.prix_min : t.grille ? detailPrix(t.grille, t, d.commune.code_insee, d.commune.nom, pas, null)?.prix ?? t.prix_min : t.prix_min
      for (const s of suggs) if (!s.complet) out.push({ tech: t, s, secteur, score: s.detourMin + secteur.penalite, prix })
    }
  }
  return out.sort((a, b) => a.score - b.score || a.s.date.localeCompare(b.s.date) || a.s.debut - b.s.debut)
}

export default function DemoPlanning({ communes, reglages, planning }: { communes: Commune[]; reglages: TarifReglages; planning: Planning }) {
  const [techs, setTechs] = useState<FauxTech[]>(() => fauxTechs(planning))
  const [n, setN] = useState(40)
  const [rdvs, setRdvs] = useState<Rdv[]>([])
  const [busy, setBusy] = useState<string>('')
  const [vue, setVue] = useState<'planning' | 'telephones' | 'demandes' | 'nouveau'>('planning')
  const [jourVu, setJourVu] = useState<string>('tous')
  const [techVu, setTechVu] = useState<string>('tous')
  const [motif, setMotif] = useState<Record<number, string>>({})
  const [nouveau, setNouveau] = useState<AdresseChoisie>({ adresse: '', lat: null, lon: null, insee: null, commune: null, codePostal: null })
  const [routes, setRoutes] = useState<Record<string, [number, number][]>>({})   // tracé routier réel par tournée (clé tech-date)
  const [routesBusy, setRoutesBusy] = useState(false)

  /** Le VRAI chemin du technicien (Mapbox Directions, trafic du jour et de l'heure) : départ → rendez-vous dans l'ordre → retour. Jamais à vol d'oiseau quand la clé est là. */
  async function tracer(liste: Rdv[], ts: FauxTech[]) {
    if (!traficDisponible) { setRoutes({}); return }
    setRoutesBusy(true)
    const out: Record<string, [number, number][]> = {}
    for (const t of ts) for (const date of jours) {
      const jour = liste.filter((x) => x.p && x.p.tech.id === t.id && x.p.s.date === date && x.etat !== 'refuse' && x.etat !== 'non_place').sort((a, b) => a.p!.s.debut - b.p!.s.debut)
      if (!jour.length) continue
      const etapes: { pt: Pt; depart: number }[] = [{ pt: t.depot, depart: t.planning.debutJour }, ...jour.map((x) => ({ pt: x.d.client, depart: x.p!.s.fin })), { pt: t.depot, depart: 0 }]
      const coords: [number, number][] = []
      for (let k = 0; k < etapes.length - 1; k++) {
        const a = etapes[k]!, b = etapes[k + 1]!
        try { const it = await itineraire(a.pt, b.pt, `${date}T${hhmm(a.depart / 60)}`); coords.push(...it.coords) } catch { coords.push([a.pt.lon, a.pt.lat], [b.pt.lon, b.pt.lat]) }
      }
      out[`${t.id}-${date}`] = coords
      setRoutes({ ...out })
    }
    setRoutesBusy(false)
  }
  const jours = useMemo(() => joursDemo(techs), [techs])

  /** Grilles de prix des deux partenaires : le vrai moteur de tarif, calculé ici une fois (quelques secondes). */
  async function grilles(ts: FauxTech[]): Promise<FauxTech[]> {
    const out: FauxTech[] = []
    for (const t of ts) {
      if (t.type === 'interne' || t.grille) { out.push(t); continue }
      setBusy(`Calcul des prix de ${t.nom}…`)
      const p = { contact_id: t.id, raison_sociale: t.nom, siret: null, adresse_depart: t.ville, depart_lat: t.depot.lat, depart_lon: t.depot.lon, prix_min: t.prix_min, prix_max: t.prix_max, interventions_min: 1, interventions_max: t.max, conso: t.conso, hauteur_m: 2, grille: null, grille_params: null, grille_calculee_at: null, deps_exclus: [], reglages: { tarifs: { carburant: t.carburant } } } as unknown as Partenaire
      // démonstration : seulement les communes de ses zones et peu de simulations (le calcul complet, lui, se fait dans Techniciens)
      try { const { grille } = await calculerGrille(p, { ...reglages, simulations: 60 }, communes.filter((c) => t.deps.includes(c.dep))); out.push({ ...t, grille }) } catch { out.push(t) }
    }
    return out
  }

  async function generer() {
    setBusy('Préparation…'); setRdvs([]); setJourVu('tous'); setTechVu('tous')
    const ts = await grilles(techs); setTechs(ts)
    const r = rng(Date.now())
    const pop = (c: Commune) => Math.max(c.population, 800)
    // des clients dans TOUTES les zones : chaque département reçoit sa part, le reste au prorata de la population
    const deps = [...new Set(ts.flatMap((t) => t.deps))]
    const parDep = Object.fromEntries(deps.map((d) => [d, communes.filter((c) => c.dep === d)]))
    const demandes: Demande[] = []
    for (let i = 1; i <= n; i++) {
      const dep = i <= deps.length * 3 ? deps[(i - 1) % deps.length]! : choisir(deps, (d) => parDep[d]!.reduce((s, c) => s + c.population, 0), r)
      const commune = choisir(parDep[dep]!, pop, r)
      const nom = `${PRENOMS[Math.floor(r() * PRENOMS.length)]} ${NOMS[Math.floor(r() * NOMS.length)]}`
      const h = 7 + Math.floor(r() * 14), m = Math.floor(r() * 4) * 15   // demandes reçues à toutes les heures (7 h → 21 h)
      demandes.push({ n: i, nom, adresse: `${Math.floor(1 + r() * 80)} ${RUES[Math.floor(r() * RUES.length)]}, ${commune.codes_postaux[0] ?? ''} ${commune.nom}`, commune, client: { lat: commune.lat + (r() - 0.5) * 0.014, lon: commune.lon + (r() - 0.5) * 0.02, }, recue: `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` })
    }
    // placement dans l'ordre d'arrivée, comme en vrai : chaque demande voit les tournées déjà remplies par les précédentes
    const faits: Rdv[] = []
    for (const d of demandes) {
      setBusy(`Placement de la demande ${d.n} / ${n}…`)
      const tour = tournees(faits, ts)
      const cand = await placer(d, ts, tour, jours, reglages.pas, new Set())
      const best = cand[0] ?? null
      faits.push({ d, p: best, etat: !best ? 'non_place' : best.tech.type === 'interne' ? 'affecte' : 'en_attente', refus: [], alternatives: cand.slice(1, 4) })
    }
    setRdvs(faits); setBusy('')
    void tracer(faits, ts)
  }

  /** Réponse du partenaire sur son téléphone : accepte, ou refuse → la demande est replacée chez le meilleur technicien suivant. */
  async function repondre(x: Rdv, accepte: boolean) {
    if (accepte) { setRdvs((l) => l.map((y) => (y === x ? { ...y, etat: 'accepte' } : y))); return }
    const m = motif[x.d.n] || MOTIFS[0]!
    setBusy(`Replacement de ${x.d.nom}…`)
    const refus = [...x.refus, { tech: x.p!.tech.nom, motif: m }]
    const sans = rdvs.map((y) => (y === x ? { ...y, etat: 'refuse' as Etat, refus } : y))
    const cand = await placer(x.d, techs, tournees(sans, techs), jours, reglages.pas, new Set(refus.map((f) => techs.find((t) => t.nom === f.tech)?.id ?? '')))
    const best = cand[0] ?? null
    const apres = sans.map((y) => (y.d.n === x.d.n ? { ...y, p: best, etat: (!best ? 'non_place' : best.tech.type === 'interne' ? 'affecte' : 'en_attente') as Etat, alternatives: cand.slice(1, 4) } : y))
    setRdvs(apres); setBusy('')
    void tracer(apres, techs)
  }
  const toutAccepter = () => setRdvs((l) => l.map((y) => (y.etat === 'en_attente' ? { ...y, etat: 'accepte' } : y)))

  // ---- vues
  const places = rdvs.filter((x) => x.p && x.etat !== 'refuse' && x.etat !== 'non_place')
  const visibles = places.filter((x) => (jourVu === 'tous' || x.p!.s.date === jourVu) && (techVu === 'tous' || x.p!.tech.id === techVu))
  const points: GeoPoint[] = visibles.map((x) => ({ id: `d${x.d.n}`, lat: x.d.client.lat, lon: x.d.client.lon, color: x.p!.tech.couleur, r: 10, label: String(x.d.n), title: `${x.d.n}. ${x.d.nom} · ${jourCourt(x.p!.s.date)} ${hhmm(x.p!.s.debut / 60)} · ${x.p!.tech.nom}` }))
  const lignes: GeoLine[] = techs.flatMap((t) => jours.flatMap((date) => {
    if ((jourVu !== 'tous' && jourVu !== date) || (techVu !== 'tous' && techVu !== t.id)) return []
    const jour = places.filter((x) => x.p!.tech.id === t.id && x.p!.s.date === date).sort((a, b) => a.p!.s.debut - b.p!.s.debut)
    if (!jour.length) return []
    const reel = routes[`${t.id}-${date}`]
    const pts: Pt[] = [t.depot, ...jour.map((x) => x.d.client), t.depot]
    return [{ id: `${t.id}-${date}`, color: t.couleur, coords: reel ?? pts.map((p): [number, number] => [p.lon, p.lat]) }]
  }))
  const depots: GeoPoint[] = techs.filter((t) => techVu === 'tous' || techVu === t.id).map((t) => ({ id: `depot-${t.id}`, lat: t.depot.lat, lon: t.depot.lon, color: t.couleur, r: 7, label: '⌂', title: `${t.nom} · départ ${t.ville}` }))
  const total = places.reduce((s, x) => s + x.p!.prix, 0)
  const attente = rdvs.filter((x) => x.etat === 'en_attente').length
  const candidats: Candidat[] = useMemo(() => { const tour = tournees(rdvs, techs); return techs.map((t) => ({ id: t.id, nom: t.nom, depot: t.depot, rdvsParJour: tour[t.id] ?? {}, maxParJour: t.max, planning: t.planning, conso: t.conso, tarif: t.type === 'interne' ? { etat: 'salarie', prix: null } : t.grille && nouveau.insee ? { etat: 'ok', prix: detailPrix(t.grille, t, nouveau.insee, nouveau.commune ?? '', reglages.pas, null)?.prix ?? null } : { etat: 'grille', prix: null } })) }, [rdvs, techs, nouveau.insee, nouveau.commune, reglages.pas])

  return (
    <section className="planning-demo">
      <div className="card">
        <h3 style={{ marginTop: 0 }}>Démonstration : tout faux, sauf les règles</h3>
        <p className="muted small" style={{ marginTop: 0 }}>Quatre faux techniciens (deux internes, deux partenaires) avec leurs zones, leurs horaires et leurs prix. Une quarantaine de fausses demandes arrivent dans toutes les zones, à toutes les heures, sur les {jours.length} prochains jours travaillés. Chacune est placée par le vrai moteur : zone desservie, secteur de la journée, détour minimal, maximum par jour, prix de la grille. Un interne reçoit le rendez-vous directement ; un partenaire reçoit une proposition sur son téléphone et répond. Rien n’est enregistré.</p>
        <div className="tech-legend" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 8, margin: '10px 0' }}>
          {techs.map((t) => <div key={t.id} className="panel" style={{ margin: 0, padding: 10, borderLeft: `5px solid ${t.couleur}` }}>
            <b>{t.nom}</b> <span className="chip grey">{t.type === 'interne' ? 'interne' : 'partenaire'}</span>
            <div className="muted small">Départ {t.ville} · {hhmm(t.planning.debutJour / 60)} – {hhmm(t.planning.finJour / 60)} · {t.max} rdv/jour max · {t.planning.joursOuvres.length === 6 ? 'lun → sam' : 'lun → ven'}</div>
            <div className="muted small">Zones {t.deps.join(', ')} · {t.type === 'interne' ? `${t.prix_min} € par pose` : `${t.prix_min} à ${t.prix_max} € selon la commune`}{t.grille ? ' · prix calculés' : ''}</div>
          </div>)}
        </div>
        <div className="sim-when">
          <label>Nombre de demandes<select value={n} onChange={(e) => setN(Number(e.target.value))}>{[20, 40, 60].map((k) => <option key={k} value={k}>{k}</option>)}</select></label>
          <button className="btn primary" disabled={!!busy} onClick={() => void generer()}>{busy ? busy : rdvs.length ? 'Regénérer' : 'Lancer la démonstration'}</button>
        </div>
      </div>

      {rdvs.length > 0 && (<>
        <div className="sim-big" style={{ marginTop: 12 }}>
          <div><b>{places.length}</b><span>rendez-vous placés sur {n} demandes</span></div>
          <div><b>{attente}</b><span>proposition(s) en attente chez les partenaires</span></div>
          <div><b>{eur(total)}</b><span>payés aux techniciens</span></div>
          <div><b>{dur(places.reduce((s, x) => s + x.p!.s.detourMin, 0))}</b><span>de détour cumulé (tournées optimisées)</span></div>
        </div>
        <div className="choix" style={{ margin: '12px 0' }}>{([['planning', 'Planning et tournées'], ['telephones', `Sur leurs téléphones${attente ? ` (${attente})` : ''}`], ['demandes', 'Les demandes, une par une'], ['nouveau', 'Prendre un nouveau rendez-vous']] as const).map(([k, l]) => <button type="button" key={k} className={vue === k ? 'on' : ''} onClick={() => setVue(k)}>{l}</button>)}</div>

        {vue === 'planning' && (<>
          <div className="choix" style={{ marginBottom: 8 }}>
            {[{ k: 'tous', l: 'Tous les jours' }, ...jours.map((d) => ({ k: d, l: jourLong(d) }))].map((o) => <button type="button" key={o.k} className={jourVu === o.k ? 'on' : ''} onClick={() => setJourVu(o.k)} style={o.k === 'tous' ? undefined : { textTransform: 'capitalize' }}>{o.l}</button>)}
          </div>
          <div className="choix" style={{ marginBottom: 8 }}>
            {[{ k: 'tous', l: 'Tous les techniciens' }, ...techs.map((t) => ({ k: t.id, l: t.nom }))].map((o) => <button type="button" key={o.k} className={techVu === o.k ? 'on' : ''} onClick={() => setTechVu(o.k)}>{o.l}</button>)}
          </div>
          <div className="tarif-map"><GeoMap fit points={[...depots, ...points]} lines={lignes} label="Tournées" />
            <div className="route-legend">{techs.filter((t) => techVu === 'tous' || techVu === t.id).map((t) => <span key={t.id}><i style={{ borderTopColor: t.couleur }} />{t.nom}</span>)}
              <span className="muted small">{!traficDisponible ? '⚠ clé Mapbox absente : tracés à vol d’oiseau' : routesBusy ? '🛣 tracé des vrais itinéraires routiers…' : '🛣 vrais itinéraires routiers (Mapbox, trafic du jour et de l’heure)'}</span></div></div>
          {techs.filter((t) => techVu === 'tous' || techVu === t.id).map((t) => jours.filter((d) => jourVu === 'tous' || jourVu === d).map((date) => {
            const jour = places.filter((x) => x.p!.tech.id === t.id && x.p!.s.date === date).sort((a, b) => a.p!.s.debut - b.p!.s.debut)
            if (!jour.length) return null
            return (
              <div key={`${t.id}${date}`} className="card" style={{ marginTop: 12, borderLeft: `5px solid ${t.couleur}` }}>
                <div className="rdv-row"><h4 style={{ margin: 0 }}><span style={{ textTransform: 'capitalize' }}>{jourLong(date)}</span> · {t.nom}</h4><b>{eur(jour.reduce((s, x) => s + x.p!.prix, 0))} · {jour.length} intervention(s)</b></div>
                <ol className="plain" style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                  {jour.map((x, i) => (
                    <li key={x.d.n} className="rdv-stop">
                      <div className="muted small">{i === 0 ? `Départ de ${t.ville}` : 'Après le rendez-vous précédent'}{x.p!.s.avant ? ` → ${dur(x.p!.s.avant.trajetMin)} de route` : x.p!.s.depuisDepotMin != null ? ` → ${dur(x.p!.s.depuisDepotMin)} de route` : ''}</div>
                      <div className="rdv-stop-main"><b>{hhmm(x.p!.s.debut / 60)}</b> <span>{x.d.n}. {x.d.nom} · {x.d.commune.nom} ({x.d.commune.dep})</span><span className={`chip ${ETAT_LABEL[x.etat][1]}`} style={{ marginLeft: 'auto' }}>{ETAT_LABEL[x.etat][0]}</span><span className="chip green">{eur(x.p!.prix)}</span></div>
                      <div className="small muted">{x.d.adresse}</div>
                    </li>))}
                </ol>
              </div>)
          }))}
        </>)}

        {vue === 'telephones' && (<>
          <p className="muted small">Ce que voit chaque technicien dans son application. Un partenaire accepte ou refuse ; un refus renvoie la demande au meilleur technicien suivant (vraie règle). {attente > 0 && <button type="button" className="btn small-btn" onClick={toutAccepter}>Tout accepter d’un coup</button>}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 12 }}>
            {techs.map((t) => {
              const miens = rdvs.filter((x) => x.p?.tech.id === t.id && x.etat !== 'refuse' && x.etat !== 'non_place').sort((a, b) => a.p!.s.date.localeCompare(b.p!.s.date) || a.p!.s.debut - b.p!.s.debut)
              return (
                <div key={t.id} className="card phone-demo" style={{ borderTop: `5px solid ${t.couleur}` }}>
                  <div className="rdv-row"><b>📱 {t.nom}</b><span className="chip grey">{t.type}</span></div>
                  {miens.length === 0 && <p className="muted small">Rien pour l’instant.</p>}
                  {miens.map((x) => (
                    <div key={x.d.n} className="panel" style={{ margin: '8px 0', padding: 10 }}>
                      <div><b>{jourCourt(x.p!.s.date)} {hhmm(x.p!.s.debut / 60)}</b> · {x.d.commune.nom} ({x.d.commune.dep}) · {eur(x.p!.prix)}</div>
                      <div className="muted small">{x.d.nom} · {x.d.adresse}</div>
                      {x.etat === 'en_attente' ? (
                        <div className="actions" style={{ marginTop: 6, flexWrap: 'wrap' }}>
                          <button type="button" className="btn primary small-btn" disabled={!!busy} onClick={() => void repondre(x, true)}>Accepter</button>
                          <select value={motif[x.d.n] ?? MOTIFS[0]} onChange={(e) => setMotif((m) => ({ ...m, [x.d.n]: e.target.value }))} aria-label="Motif du refus">{MOTIFS.map((m) => <option key={m}>{m}</option>)}</select>
                          <button type="button" className="btn danger small-btn" disabled={!!busy} onClick={() => void repondre(x, false)}>Refuser</button>
                        </div>
                      ) : <span className={`chip ${ETAT_LABEL[x.etat][1]}`}>{x.etat === 'affecte' ? 'Dans sa tournée (interne : pas de réponse à donner)' : ETAT_LABEL[x.etat][0]}</span>}
                    </div>))}
                </div>)
            })}
          </div>
        </>)}

        {vue === 'demandes' && (
          <table className="dtable" style={{ marginTop: 8 }}>
            <thead><tr><th>N°</th><th>Reçue</th><th>Client</th><th>Commune</th><th>Placée</th><th>Technicien</th><th>Prix</th><th>Pourquoi</th><th>État</th></tr></thead>
            <tbody>{rdvs.map((x) => (
              <tr key={x.d.n}>
                <td>{x.d.n}</td><td>{x.d.recue}</td><td>{x.d.nom}</td><td>{x.d.commune.nom} ({x.d.commune.dep})</td>
                <td>{x.p ? <span style={{ textTransform: 'capitalize' }}>{jourCourt(x.p.s.date)} {hhmm(x.p.s.debut / 60)}</span> : '—'}</td>
                <td>{x.p ? <span style={{ color: x.p.tech.couleur, fontWeight: 700 }}>{x.p.tech.nom}</span> : '—'}</td>
                <td>{x.p ? eur(x.p.prix) : '—'}</td>
                <td className="small">{x.refus.length > 0 && <span>❌ refusé par {x.refus.map((f) => `${f.tech} (${f.motif.toLowerCase()})`).join(', ')} · </span>}{x.p ? <>{x.p.secteur.etat === 'meme' ? '📍 dans son secteur du jour' : x.p.secteur.etat === 'doublon' ? 'ℹ un collègue est déjà sur la zone' : '📍 journée libre'} · {x.p.s.detourMin <= planning.detourBonMin ? '🟢 sur le trajet' : `🟠 +${dur(x.p.s.detourMin)}`}{x.alternatives.length ? ` · ${x.alternatives.length} autre(s) créneau(x) examiné(s)` : ''}{x.refus.length ? ' · replacé automatiquement' : ''}</> : x.refus.length ? 'aucun autre technicien disponible dans cette zone sur ces jours : l’équipe choisit à la main (comme en vrai).' : 'Aucun technicien disponible dans cette zone sur ces jours (zones, horaires ou journées pleines) : l’équipe choisit à la main.'}</td>
                <td><span className={`chip ${ETAT_LABEL[x.etat][1]}`}>{ETAT_LABEL[x.etat][0]}</span></td>
              </tr>))}</tbody>
          </table>)}

        {vue === 'nouveau' && (
          <div>
            <div className="card"><h3 style={{ marginTop: 0 }}>Prendre un nouveau rendez-vous, avec les tournées déjà remplies</h3>
              <p className="muted small" style={{ marginTop: 0 }}>Saisis une adresse : le vrai écran de suggestion compare les quatre techniciens (zones, secteur du jour, détour, prix, météo sur place) et classe les créneaux.</p>
              <AdresseInput label="Adresse du client" value={nouveau.adresse} geo={nouveau.lat != null} onChange={setNouveau} /></div>
            <SuggestionsRdv client={nouveau.lat != null && nouveau.lon != null ? { lat: nouveau.lat, lon: nouveau.lon } : null} clientDep={nouveau.insee?.slice(0, 2) ?? nouveau.codePostal?.slice(0, 2) ?? null} candidats={candidats} planning={planning} prixLitre={reglages.gazole} />
          </div>)}
      </>)}
    </section>)
}
