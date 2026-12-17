import { useEffect, useMemo, useState } from 'react'
import GeoMap, { couleurPrix, type GeoArea, type GeoPoint } from '../ui/GeoMap'
import { chargerParkings, type Parking } from '../rdv/data'
import { STATUT_LABEL, itineraireUrl, parkingsUtilisables, plusProches, streetViewUrl } from '../../supabase/functions/_shared/meteo'
import { TarifTechnicien } from '../vendor'
import { detailPrix, horsZone, peutCalculer, rangDepartement, type Partenaire, type TarifReglages } from './grille'
import type { Commune } from './communes'
import { meteoActuelle, radarPluie, type MeteoActuelle, type Radar } from '../rdv/meteoDirect'
import SimulateurTrajet, { type TraceVue } from './SimulateurTrajet'

const COUL_P: Record<string, string> = { confirme: '#157A53', terrain: '#157A53', officiel: '#17428F', osm: '#6B7A99', a_verifier: '#D98E04' }
const eur = (n: number) => `${n.toFixed(2).replace('.', ',')} €`
const mn = (n: number) => `${Math.round(n)} min`



/** Météo en direct (Open-Meteo) au point donné. */
function MeteoDirect({ titre, lat, lon }: { titre: string; lat: number; lon: number }) {
  const [m, setM] = useState<MeteoActuelle | null>(null); const [err, setErr] = useState(false)
  useEffect(() => { setM(null); setErr(false); meteoActuelle(lat, lon).then(setM).catch(() => setErr(true)) }, [lat, lon])
  if (err) return null
  if (!m) return <p className="muted small">Météo en direct…</p>
  return <p style={{ margin: '6px 0' }}>🌡 <b>{titre}</b> : {Math.round(m.temp)} °C actuellement <span className="muted small">(à {m.heure})</span></p>
}

function Proches({ titre, lat, lon, parkings, hauteurM }: { titre: string; lat: number; lon: number; parkings: Parking[]; hauteurM: number }) {
  const l = plusProches(lat, lon, parkings, 5)
  if (!l.length) return null
  return (
    <aside className="card commune-fiche" aria-label={`Parkings proches de ${titre}`}>
      <h4>🅿 Parkings couverts proches de {titre}</h4>
      <ul className="plain">{l.map((p) => (
        <li key={p.id}><b>{p.nom}</b> · {p.commune} — {p.km.toFixed(1).replace('.', ',')} km · {p.type ?? 'type ?'}{p.hauteur_cm ? ` · ${(p.hauteur_cm / 100).toFixed(2).replace('.', ',')} m` : ''}{p.hauteur_cm && p.hauteur_cm < hauteurM * 100 ? ' ⚠ trop bas' : ''} · <span className="muted">{STATUT_LABEL[p.statut] ?? p.statut}</span>
          {' '}<a href={itineraireUrl(lat, lon, p)} target="_blank" rel="noreferrer">Itinéraire</a></li>))}</ul>
    </aside>)
}

// Carte de l'Île-de-France par commune, colorée selon le prix du partenaire. Le point de départ se déplace en glissant-déposant ;
// « Recalculer » enregistre le nouveau départ et relance le calcul. Un clic sur une commune ouvre sa fiche.
export default function TarifMap({ partenaire, communes, reglages, busy, onClose, onMoveDepart }: {
  partenaire: Partenaire; communes: Commune[]; reglages: TarifReglages; busy: boolean; onClose: () => void
  onMoveDepart: (lat: number, lon: number) => void
}) {
  const g = partenaire.grille
  const [depart, setDepart] = useState(peutCalculer(partenaire) ? { lat: partenaire.depart_lat!, lon: partenaire.depart_lon! } : null)
  const [sel, setSel] = useState<string | null>(null)
  // Parkings couverts : chargés une fois ; affichés sur la carte à la demande (toute l'Île-de-France), toujours listés « autour » d'un lieu
  const [parkings, setParkings] = useState<Parking[]>([])
  const [voirP, setVoirP] = useState(false)
  const [voirRadar, setVoirRadar] = useState(false)
  const [radar, setRadar] = useState<Radar | null>(null)
  const [pluie, setPluie] = useState<boolean | null>(null)
  useEffect(() => { if (voirRadar) radarPluie().then((r) => { setRadar(r); setPluie(null); r.pluieIdf().then(setPluie).catch(() => setPluie(null)) }).catch(() => { setRadar(null); setVoirRadar(false) }) }, [voirRadar])
  const [selP, setSelP] = useState<string | null>(null)
  useEffect(() => { chargerParkings().then(setParkings).catch(() => setParkings([])) }, [])
  const utiles = useMemo(() => parkingsUtilisables(parkings), [parkings])
  const [trace, setTrace] = useState<TraceVue | null>(null)
  useEffect(() => { if (peutCalculer(partenaire)) setDepart({ lat: partenaire.depart_lat!, lon: partenaire.depart_lon! }) }, [partenaire.depart_lat, partenaire.depart_lon]) // eslint-disable-line react-hooks/exhaustive-deps
  const deplace = !!depart && (depart.lat !== partenaire.depart_lat || depart.lon !== partenaire.depart_lon)

  // Contours des communes (public/data/communes-idf.geo.json), chargés une fois
  const [contours, setContours] = useState<Record<string, number[][][][]> | null>(null)
  useEffect(() => { fetch('/data/communes-idf.geo.json').then((r) => r.json()).then(setContours).catch(() => setContours({})) }, [])

  const areas: GeoArea[] = useMemo(() => (g && contours ? communes.flatMap((c) => {
    const rings = contours[c.code_insee]; if (!rings) return []
    const i = g.insee.indexOf(c.code_insee)
    const t = i < 0 ? 0 : (g.exact[i]! - Number(partenaire.prix_min)) / Math.max(0.01, Number(partenaire.prix_max) - Number(partenaire.prix_min))
    const hz = horsZone(partenaire, c.dep)
    return [{ id: c.code_insee, rings, color: i < 0 || hz ? '#9AA7B8' : couleurPrix(t), title: c.nom, sub: i < 0 ? 'pas de tarif' : hz ? 'Hors zone (non desservi)' : `${g.prix[i]} € · ${c.dep}` }]
  }) : []), [g, contours, communes, partenaire])

  const pointsCarte: GeoPoint[] = useMemo(() => [
    ...(voirP ? utiles.map((p) => ({ id: `p:${p.id}`, lat: p.lat, lon: p.lon, color: COUL_P[p.statut] ?? '#6B7A99', r: 5.5, title: `🅿 ${p.nom} · ${p.commune ?? ''} · ${STATUT_LABEL[p.statut] ?? p.statut}` })) : []),
    ...(trace ? [{ id: 'arrivee', lat: trace.arrivee.lat, lon: trace.arrivee.lon, color: '#C0392B', r: 9, title: trace.arrivee.label }] : []),
  ], [voirP, utiles, trace])
  const pCur = selP ? parkings.find((p) => `p:${p.id}` === selP) ?? null : null

  const c = communes.find((x) => x.code_insee === sel) ?? null
  const direct = c && depart ? TarifTechnicien.estimerTrajet(depart.lat, depart.lon, c.lat, c.lon, { creneau: reglages.creneau, conso: Number(partenaire.conso), prixCarburant: reglages.gazole }) : null
  const hz = !!c && horsZone(partenaire, c.dep)
  const d = c && g && !hz ? detailPrix(g, partenaire, c.code_insee, c.nom, reglages.pas, direct) : null
  const rang = c && g ? rangDepartement(g, communes, c.code_insee) : null

  return (
    <div className="tarif-map">
      <div className="rdv-row"><h3 style={{ margin: 0 }}>Carte des prix · {partenaire.raison_sociale || 'Partenaire'}</h3><button className="btn" onClick={onClose}>Fermer la carte</button></div>
      {!g ? <p className="alert-o">Calcule d’abord la grille de ce partenaire.</p> : (
        <>
          <div className="p-toggle"><button type="button" className={voirP ? 'btn primary' : 'btn'} onClick={() => setVoirP((v) => !v)}>🅿 {voirP ? 'Masquer' : 'Afficher'} les parkings couverts d’Île-de-France ({utiles.length})</button>
            <button type="button" className={voirRadar ? 'btn primary' : 'btn'} onClick={() => setVoirRadar((v) => !v)}>🌧 {voirRadar ? 'Masquer' : 'Afficher'} le radar de pluie en direct{voirRadar && radar ? ` (${radar.heure})` : ''}</button>
            {voirRadar && radar && pluie !== null && <span className={pluie ? 'alert-o' : 'okmsg'} style={{ padding: '4px 10px', borderRadius: 8 }}>{pluie ? '🌧 Pluie détectée sur l’Île-de-France' : '☀️ Aucune pluie détectée en ce moment sur l’Île-de-France'}</span>}
            {voirP && <span className="legend-statuts">{(['confirme', 'officiel', 'osm', 'a_verifier'] as const).map((s) => <span key={s}><i style={{ background: COUL_P[s] }} />{s === 'confirme' ? 'Confirmé / sur place' : STATUT_LABEL[s]}</span>)}</span>}</div>
          <div className="legend-prix"><span>{eur(Number(partenaire.prix_min))}</span><i /><span>{eur(Number(partenaire.prix_max))}</span></div>
          <GeoMap fit={!!trace} points={pointsCarte} areas={areas} overlay={voirRadar && radar ? { url: radar.url } : null} lines={trace ? [...(trace.alt ? [{ id: 'alt', coords: trace.alt.coords, alt: true }] : []), { id: 'trace', coords: trace.coords }] : []} marker={depart ? { ...depart, label: 'Départ' } : null} selectedId={selP ?? sel} onSelect={(id) => { if (id.startsWith('p:')) setSelP(id); else { setSelP(null); setSel(id) } }} onMarkerMove={(lat, lon) => setDepart({ lat, lon })} label="Prix par commune" />
          {trace && <div className="route-legend"><span><i />Chemin principal : <b>{Math.round(trace.minutes)} min · {trace.km.toFixed(1).replace('.', ',')} km</b></span>
            {trace.alt ? <span><i className="alt" />Alternatif, non retenu : {Math.round(trace.alt.minutes)} min · {trace.alt.km.toFixed(1).replace('.', ',')} km ({trace.alt.minutes - trace.minutes >= 0 ? '+' : '−'}{Math.abs(Math.round(trace.alt.minutes - trace.minutes))} min)</span> : <span className="muted">Pas d’autre chemin crédible proposé.</span>}</div>}
          <p className="hint">Survole une commune pour voir son tarif (sur téléphone : touche-la). Glisse le repère « Départ » pour simuler un autre point de départ, puis recalcule.</p>
          {deplace && <div className="actions"><button className="btn primary" disabled={busy} onClick={() => depart && onMoveDepart(depart.lat, depart.lon)}>{busy ? 'Calcul en cours…' : 'Recalculer avec ce départ'}</button>
            <button className="btn" onClick={() => setDepart({ lat: partenaire.depart_lat!, lon: partenaire.depart_lon! })}>Annuler</button></div>}
        </>)}
      {c && hz && <aside className="card commune-fiche"><h4>{c.nom} — hors zone</h4><p className="alert-o">Ce partenaire ne dessert pas le département {c.dep} : pas d’intervention, pas de prix.</p></aside>}
      {c && d && (
        <aside className="card commune-fiche" aria-label={`Fiche ${c.nom}`}>
          <p className="muted small">{c.dep} › {c.codes_postaux[0] ?? '—'} › {c.nom}</p>
          <h4>{c.nom} — {eur(d.prix)}</h4>
          <ul className="plain">
            <li>Population : {c.population.toLocaleString('fr-FR')} habitants</li>
            {rang && <li>Rang de prix dans le {c.dep} : {rang.rang} sur {rang.sur} (1 = la moins chère)</li>}
            {d.directKm != null && <li>Trajet direct : {d.directKm.toFixed(1).replace('.', ',')} km · {mn(d.directMinFluide!)} sans trafic · {mn(d.directMinTrafic!)} avec bouchons · {eur(d.directEssence!)} de carburant</li>}
            <li>Détour en tournée : {d.detourKm.toFixed(1).replace('.', ',')} km · {mn(d.detourMinFluide)} sans trafic · {mn(d.detourMinTrafic)} avec bouchons · {d.detourLitres.toFixed(2).replace('.', ',')} L</li>
            <li>Prix de base {eur(d.prixMin)} + part trajet {eur(d.partTrajet)} = {eur(d.prixExact)} → arrondi {eur(d.prix)}</li>
            <li>Carburant estimé (détour moyen) : {eur(d.detourEssence)}</li>
          </ul>
          <p className="hint">Estimations : bouchons simulés, pas de trafic en temps réel.</p>
        </aside>)}
      {pCur && <aside className="card commune-fiche" aria-label={`Parking ${pCur.nom}`}>
        <h4>🅿 {pCur.nom}</h4>
        <ul className="plain"><li>{pCur.adresse ?? pCur.commune}{pCur.dep ? ` (${pCur.dep})` : ''}</li><li>{pCur.type ?? 'Type inconnu'}{pCur.hauteur_cm ? ` · hauteur ${(pCur.hauteur_cm / 100).toFixed(2).replace('.', ',')} m` : ' · hauteur inconnue'}{pCur.places ? ` · ${pCur.places} places` : ''}</li>
          <li>Statut : {STATUT_LABEL[pCur.statut] ?? pCur.statut}</li></ul>
        <p><a href={itineraireUrl(partenaire.depart_lat ?? pCur.lat, partenaire.depart_lon ?? pCur.lon, pCur)} target="_blank" rel="noreferrer">Itinéraire</a> · <a href={streetViewUrl(pCur)} target="_blank" rel="noreferrer">Street View</a></p>
        <Proches titre={pCur.nom} lat={pCur.lat} lon={pCur.lon} parkings={utiles.filter((x) => x.id !== pCur.id)} hauteurM={Number(partenaire.hauteur_m)} />
      </aside>}
      {c && <MeteoDirect titre={c.nom} lat={c.lat} lon={c.lon} />}
      {c && <Proches titre={c.nom} lat={c.lat} lon={c.lon} parkings={utiles} hauteurM={Number(partenaire.hauteur_m)} />}
      {trace && <MeteoDirect titre={trace.arrivee.label} lat={trace.arrivee.lat} lon={trace.arrivee.lon} />}
      {trace && <Proches titre={`l’arrivée (${trace.arrivee.label})`} lat={trace.arrivee.lat} lon={trace.arrivee.lon} parkings={utiles} hauteurM={Number(partenaire.hauteur_m)} />}
      <SimulateurTrajet partenaire={partenaire} communes={communes} reglages={reglages} onTrace={setTrace} />
    </div>)
}
