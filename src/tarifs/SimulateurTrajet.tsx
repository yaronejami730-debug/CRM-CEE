import { useEffect, useMemo, useState } from 'react'
import AdresseInput, { type AdresseChoisie } from '../rdv/AdresseInput'
import { couleurPrix } from '../ui/GeoMap'
import { TarifTechnicien } from '../vendor'
import { detailPrix, horsZone, type Partenaire, type TarifReglages } from './grille'
import { trouverCommune, type Commune } from './communes'
import { courbeJour, departPourArriverF, dureeA, dureeCourbe, hhmm, parseHeure, strategie, type PointJour } from './trajetHoraire'
import { degres, pluiePrevue, temperatureRdv, type TempRdv } from '../rdv/meteoDirect'
import { courbeReelle, itineraire, traficDisponible } from './mapboxTrafic'
import DateChamp from '../ui/DateChamp'

const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`
const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`)
/** Prochain jour ouvré (lundi à vendredi), demain au plus tôt : le trafic prévu par Mapbox dépend du jour de la semaine. */
function prochainJourOuvre(): string {
  const d = new Date(); d.setDate(d.getDate() + 1)
  while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const VIDE: AdresseChoisie = { adresse: '', lat: null, lon: null, insee: null, commune: null, codePostal: null }

// Simulateur de trajet : départ (celui du partenaire par défaut) → n'importe quelle adresse (autocomplétion), temps selon l'heure de départ
// ou heure de départ conseillée pour arriver à une heure donnée, et créneau le plus stratégique de la journée.
export interface TraceVue { coords: [number, number][]; minutes: number; km: number; alt: { coords: [number, number][]; minutes: number; km: number } | null; arrivee: { lat: number; lon: number; label: string } }
export default function SimulateurTrajet({ partenaire, communes, reglages, onTrace }: { partenaire: Partenaire; communes: Commune[]; reglages: TarifReglages; onTrace?: (t: TraceVue | null) => void }) {
  const [dep, setDep] = useState<AdresseChoisie>({ ...VIDE, adresse: partenaire.adresse_depart ?? '', lat: partenaire.depart_lat, lon: partenaire.depart_lon })
  const [arr, setArr] = useState<AdresseChoisie>(VIDE)
  const [mode, setMode] = useState<'partir' | 'arriver'>('partir')
  const [heure, setHeure] = useState('08:00')
  const [date, setDate] = useState(prochainJourOuvre)
  const [reel, setReel] = useState<{ points: PointJour[]; km: number } | null>(null)
  const [tempArr, setTempArr] = useState<TempRdv | null | undefined>(undefined)
  const [etat, setEtat] = useState<'' | 'charge' | 'erreur'>('')

  const ok = dep.lat != null && dep.lon != null && arr.lat != null && arr.lon != null
  const base = useMemo(() => (ok ? TarifTechnicien.estimerTrajet(dep.lat!, dep.lon!, arr.lat!, arr.lon!, { creneau: 'pointe', conso: Number(partenaire.conso), prixCarburant: reglages.gazole }) : null), [ok, dep.lat, dep.lon, arr.lat, arr.lon, partenaire.conso, reglages.gazole])
  // Trafic réel (Mapbox) pour la date choisie ; sinon simulation du moteur
  useEffect(() => {
    setReel(null)
    if (!ok || !traficDisponible) { setEtat(''); return }
    let vivant = true; setEtat('charge')
    courbeReelle({ lat: dep.lat!, lon: dep.lon! }, { lat: arr.lat!, lon: arr.lon! }, date)
      .then((r) => { if (vivant) { setReel(r); setEtat('') } })
      .catch(() => { if (vivant) setEtat('erreur') })
    return () => { vivant = false }
  }, [ok, dep.lat, dep.lon, arr.lat, arr.lon, date])

  const h = parseHeure(heure) ?? 8
  const tf0 = base?.minFluide ?? 0, tp0 = base?.minTrafic ?? 0   // simulation : fluide / pointe
  const jour = useMemo(() => (reel ? reel.points : base ? courbeJour(tf0, tp0) : []), [reel, base, tf0, tp0])
  const f = (x: number) => (reel ? dureeCourbe(reel.points, x) : dureeA(x, tf0, tp0))
  const km = reel?.km ?? base?.km ?? 0
  const tf = reel ? Math.min(...reel.points.map((p) => p.min)) : tf0   // meilleur cas de la journée (référence « sans trafic »)
  const tp = reel ? Math.max(...reel.points.map((p) => p.min)) : tp0
  const hDepart = jour.length ? (mode === 'partir' ? h : departPourArriverF(h, f)) : h
  const minutes = jour.length ? f(hDepart) : 0
  const litres = jour.length ? km * Number(partenaire.conso) / 100 * (1 + 0.3 * Math.max(0, (tf > 0 ? minutes / tf : 1) - 1)) : 0
  const strat = useMemo(() => (jour.length ? strategie(jour) : null), [jour])
  const barres = reel ? jour : jour.filter((_, i) => i % 2 === 0)   // réel : une barre par heure ; simulation : toutes les 30 min
  const hMin = Math.min(...barres.map((b) => b.min), Infinity), hMax = Math.max(...barres.map((b) => b.min), 0)

  // Tracé du chemin sur la carte (au départ de l'heure retenue, arrondie au quart d'heure)
  const quart = Math.round(hDepart * 4) / 4
  useEffect(() => {
    if (!onTrace) return
    if (!ok || !traficDisponible) { onTrace(null); return }
    let vivant = true
    itineraire({ lat: dep.lat!, lon: dep.lon! }, { lat: arr.lat!, lon: arr.lon! }, `${date}T${hhmm(quart)}`)
      .then((r) => { if (vivant) onTrace({ coords: r.coords, minutes: r.minutes, km: r.km, alt: r.alternatives[0] ?? null, arrivee: { lat: arr.lat!, lon: arr.lon!, label: arr.commune ?? 'Arrivée' } }) })
      .catch(() => { if (vivant) onTrace(null) })
    return () => { vivant = false }
  }, [ok, dep.lat, dep.lon, arr.lat, arr.lon, arr.commune, date, quart]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => onTrace?.(null), []) // eslint-disable-line react-hooks/exhaustive-deps

  // température de l'adresse d'ARRIVÉE à l'heure d'arrivée prévue
  const hArrivee = hDepart + minutes / 60
  useEffect(() => {
    if (!ok) { setTempArr(undefined); return }
    let vivant = true; setTempArr(undefined)
    temperatureRdv(arr.lat!, arr.lon!, date, hArrivee).then((r) => { if (vivant) setTempArr(r) }).catch(() => { if (vivant) setTempArr(null) })
    return () => { vivant = false }
  }, [ok, arr.lat, arr.lon, date, Math.floor(hArrivee)]) // eslint-disable-line react-hooks/exhaustive-deps

  const commune = ok ? trouverCommune(communes, { insee: arr.insee, codePostal: arr.codePostal, lat: arr.lat, lon: arr.lon }) : null
  const hz = !!commune && horsZone(partenaire, commune.dep)
  const prix = commune && partenaire.grille && !hz ? detailPrix(partenaire.grille, partenaire, commune.code_insee, commune.nom, reglages.pas, null)?.prix ?? null : null

  return (
    <section className="card sim-trajet" aria-label="Simulateur de trajet">
      <h3 style={{ marginTop: 0 }}>Simuler un trajet</h3>
      <div className="row2">
        <AdresseInput label="Départ" value={dep.adresse} geo={dep.lat != null} onChange={setDep} />
        <AdresseInput label="Arrivée (n’importe quelle adresse)" value={arr.adresse} geo={arr.lat != null} onChange={setArr} />
      </div>
      <div className="sim-when">
        <div className="choix">{([['partir', 'Je pars à'], ['arriver', 'Je dois arriver à']] as const).map(([k, l]) => <button type="button" key={k} className={mode === k ? 'on' : ''} onClick={() => setMode(k)}>{l}</button>)}</div>
        <input type="time" value={heure} onChange={(e) => setHeure(e.target.value)} aria-label="Heure" />
        {traficDisponible && <DateChamp value={date} onChange={(v) => setDate(v)} aria-label="Jour" />}
      </div>

      {!ok && <p className="hint">Choisis une adresse de départ et une adresse d’arrivée dans les propositions pour calculer le temps de trajet.</p>}
      {ok && etat === 'charge' && <p className="hint">Lecture du trafic Mapbox pour la journée…</p>}
      {ok && etat !== 'charge' && base && strat && (
        <>
          <div className="sim-big">
            <div><b>{dur(minutes)}</b><span>de trajet à {hhmm(hDepart)}</span></div>
            <div><b>{hhmm(hDepart)} → {hhmm(hDepart + minutes / 60)}</b><span>{mode === 'arriver' ? 'départ conseillé → arrivée' : 'départ → arrivée'}</span></div>
            <div><b>{km.toFixed(1).replace('.', ',')} km</b><span>{litres.toFixed(1).replace('.', ',')} L · {eur(litres * reglages.gazole)} de carburant</span></div>
            <div><b>🌡 {degres(tempArr?.prevue ?? null)}</b><span>{tempArr === undefined ? 'lecture…' : tempArr === null ? 'indisponible' : `à l’arrivée (${hhmm(hArrivee)}) · ${pluiePrevue(tempArr) ? '🌧 pluie prévue' : '☀️ pas de pluie prévue'}`}</span></div>
            <div><b>{hz ? 'Hors zone' : prix != null ? `${prix} €` : '—'}</b><span>{commune ? `tarif ${commune.nom}` : 'tarif'}{prix == null && !hz ? ' (calcule la grille)' : ''}</span></div>
          </div>
          <p className="muted small" style={{ margin: '4px 0 10px' }}>{reel ? 'Meilleur moment de la journée' : 'Sans trafic'} : {dur(tf)} · {reel ? 'pire moment' : 'en pleine pointe'} : {dur(tp)} · aller-retour à cette heure ≈ {dur(minutes * 2)}</p>

          <div className="sim-chart" role="img" aria-label="Durée du trajet selon l’heure de départ">
            {barres.map((b) => {
              const t = hMax > hMin ? (b.min - hMin) / (hMax - hMin) : 0
              const cur = Math.abs(b.h - hDepart) < 0.26
              return <div key={b.h} className={`sim-bar${cur ? ' cur' : ''}`} title={`Départ ${hhmm(b.h)} : ${dur(b.min)}`}>
                <i style={{ height: `${28 + 72 * (hMax > 0 ? b.min / hMax : 0)}%`, background: couleurPrix(t) }} />
                {Number.isInteger(b.h) && b.h % 2 === 1 ? <em>{b.h}h</em> : <em />}
              </div>
            })}
          </div>
          <div className="sim-strat">
            <b>Le plus stratégique</b>
            <span>Partir à <b>{hhmm(strat.best.h)}</b> : {dur(strat.best.min)} de trajet.</span>
            <span>À éviter : <b>{hhmm(strat.worst.h)}</b> ({dur(strat.worst.min)}), soit <b>{dur(strat.gain)}</b> de plus.</span>
            {minutes - strat.best.min > 3 && <span>Au départ de {hhmm(hDepart)}, tu perds <b>{dur(minutes - strat.best.min)}</b> par rapport au meilleur créneau.</span>}
          </div>
          {reel ? <p className="okmsg">Trafic réel Mapbox · prévision pour le {new Date(`${date}T12:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })} (trafic en direct et habitudes de circulation par heure).</p>
            : <p className="hint">{etat === 'erreur' ? 'Trafic Mapbox indisponible pour le moment : ' : ''}Estimation du moteur (pointes vers 8 h 30 et 18 h), pas du trafic réel.</p>}
        </>)}
    </section>)
}
