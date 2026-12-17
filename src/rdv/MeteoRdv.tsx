import { useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '../supabase'
import { TarifTechnicien, MeteoParkings } from '../vendor'
import { creneauHeures, itineraireUrl, joursAvant, parkingsUtilisables, STATUT_LABEL, streetViewUrl, type ResultatMeteo, type Verdict } from '../../supabase/functions/_shared/meteo'
import type { Dossier } from '../dossiers/types'
import { dateTimeFR } from '../dossiers/types'
import { aujourdhuiISO, chargerParkings, meteoRdv, reglages, type Parking } from './data'

export const VERDICT_LABEL: Record<Verdict, string> = { favorable: 'Temps favorable', pluie: 'Pluie probable', trop_tot: 'Trop tôt pour savoir' }
export const VERDICT_TONE: Record<Verdict, string> = { favorable: 'green', pluie: 'red', trop_tot: 'grey' }
const icone = (code: number | null, proba: number) => (code == null ? (proba >= 40 ? '🌧' : '☀️') : code >= 95 ? '⛈' : code >= 71 && code <= 77 ? '❄️' : code >= 51 ? '🌧' : code >= 45 ? '🌫' : code >= 2 ? '⛅' : '☀️')
const SOURCE_TONE: Record<string, string> = { confirme: 'green', terrain: 'green', officiel: 'blue', osm: 'grey', a_verifier: 'amber', ko: 'red' }

// Météo du rendez-vous : se lance seule dès que l'adresse (localisée), la date et le créneau sont renseignés. Prévision Open-Meteo, estimation.
export default function MeteoRdv({ dossier, hauteurM, onChange }: { dossier: Dossier; hauteurM?: number | null; onChange: () => void }) {
  const [res, setRes] = useState<ResultatMeteo | null>(null)
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)
  const [parkings, setParkings] = useState<Parking[] | null>(null)
  const [confirmes, setConfirmes] = useState(false)
  const [busy, setBusy] = useState(false)
  const logged = useRef('')

  const { rdv_lat: lat, rdv_lon: lon, date_intervention: date } = dossier
  const [debut, fin] = useMemo(() => creneauHeures(dossier.creneau, dossier.heure_intervention, dossier.heure_fin_intervention), [dossier.creneau, dossier.heure_intervention, dossier.heure_fin_intervention])
  const pret = lat != null && lon != null && !!date
  const jours = date ? joursAvant(date, aujourdhuiISO()) : 0

  useEffect(() => {
    if (!pret) { setRes(null); return }
    let mort = false
    setLoading(true); setErr('')
    reglages().then((r) => meteoRdv(lat!, lon!, date!, debut, fin, r.meteo, aujourdhuiISO()))
      .then((m) => { if (!mort) setRes(m) })
      .catch((e) => { if (!mort) setErr((e as Error).message || 'Météo indisponible') })
      .finally(() => { if (!mort) setLoading(false) })
    return () => { mort = true }
  }, [pret, lat, lon, date, debut, fin])

  // Historique : on enregistre quand le verdict change (ou toutes les 6 h), jamais à chaque affichage
  useEffect(() => {
    if (!res || !navigator.onLine || jours < 0) return
    const cle = `${dossier.id}|${date}|${debut}|${fin}|${res.verdict}`
    const vieux = !dossier.meteo_checked_at || Date.now() - new Date(dossier.meteo_checked_at).getTime() > 6 * 3600_000
    if (logged.current === cle || (dossier.meteo_verdict === res.verdict && !vieux)) return
    logged.current = cle
    void (async () => {
      await supabase.from('meteo_checks').insert({ dossier_id: dossier.id, kind: 'manuel', proba_max: res.probaMax, pluie_mm: res.pluieMm, temp_min: res.tempMin, verdict: res.verdict, precedent: dossier.meteo_verdict ?? null,
        details: { heures: res.heures, debut, fin } })
      await supabase.from('dossiers').update({ meteo_verdict: res.verdict, meteo_checked_at: new Date().toISOString() }).eq('id', dossier.id)
      onChange()
    })()
  }, [res, dossier.id, dossier.meteo_verdict, dossier.meteo_checked_at, date, debut, fin, jours, onChange])

  // Parkings : chargés seulement quand la pluie est probable (ou quand un parking est déjà choisi)
  const veutParkings = res?.verdict === 'pluie'
  useEffect(() => { if (veutParkings && !parkings) chargerParkings().then(setParkings).catch(() => setParkings([])) }, [veutParkings, parkings])
  const proches = useMemo(() => {
    if (!parkings || lat == null || lon == null) return []
    const ok = parkingsUtilisables(parkings, { hauteurM, confirmesSeulement: confirmes })
    return MeteoParkings.parkingsProches(lat, lon, ok, 5).map((p) => ({ ...p, min: Math.round(TarifTechnicien.estimerTrajet(lat, lon, p.lat, p.lon).minTrafic) }))
  }, [parkings, lat, lon, hauteurM, confirmes])

  async function choisir(p: Parking | null) {
    setBusy(true)
    await supabase.from('dossiers').update({ rdv_parking_id: p?.id ?? null, rdv_parking_nom: p?.nom ?? null }).eq('id', dossier.id)
    setBusy(false); onChange()
  }

  if (!pret) return <p className="muted small">Météo : renseigne l’adresse d’intervention (choisis une proposition), la date et l’heure pour la vérifier automatiquement.</p>
  return (
    <div className="rdv-meteo">
      <div className="rdv-row">
        {loading && !res ? <span className="chip grey">Vérification…</span> : res && <span className={`chip ${VERDICT_TONE[res.verdict]}`}>{res.verdict === 'favorable' ? '☀️' : res.verdict === 'pluie' ? '🌧' : '⏳'} {VERDICT_LABEL[res.verdict]}</span>}
        {res && res.probaMax != null && <span className="muted small">Pluie max {res.probaMax} % · {res.pluieMm} mm · de {debut} h à {fin} h</span>}
        {res?.verdict === 'trop_tot' && <span className="muted small">Open-Meteo ne prévoit que 16 jours : à revoir à l’approche du rendez-vous.</span>}
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {res?.froid && <p className="alert-o">❄️ Température minimale {res.tempMin} °C sur le créneau : risque pour la colle du pare-brise.</p>}
      {res && res.heures.length > 0 && (
        <div className="rdv-hours" aria-label="Détail heure par heure">
          {res.heures.map((h) => (
            <div key={h.heure} className={`rdv-h ${h.proba >= 40 || h.mm >= 0.3 ? 'rain' : ''}`}><b>{h.heure} h</b><span>{icone(h.code, h.proba)}</span><span>{h.proba} %</span><span>{h.mm} mm</span><span>{h.temp != null ? `${Math.round(h.temp)} °C` : '—'}</span></div>))}
        </div>)}
      <p className="hint">Prévision estimée (Open-Meteo), mise à jour automatiquement chaque jour et plus finement à J-3, J-1 et le jour J.</p>

      {dossier.rdv_parking_id && (
        <div className="rdv-parking chosen">
          <b>🅿️ Lieu du rendez-vous : {dossier.rdv_parking_nom ?? 'parking couvert'}</b>
          <span className="muted small">L’adresse du client est conservée sur le dossier.</span>
          <div className="actions"><button className="btn" disabled={busy} onClick={() => void choisir(null)}>Revenir à l’adresse du client</button></div>
          {res?.verdict === 'favorable' && <p className="okmsg">Le temps est redevenu favorable : tu peux proposer au client de revenir à son adresse.</p>}
        </div>)}

      {veutParkings && (
        <div className="rdv-parkings">
          <h4>Parkings couverts les plus proches</h4>
          <label className="chk"><input type="checkbox" checked={confirmes} onChange={(e) => setConfirmes(e.target.checked)} /> Seulement les parkings confirmés</label>
          {hauteurM != null && <p className="muted small">Hauteur du véhicule du technicien : {hauteurM.toFixed(2).replace('.', ',')} m (les parkings plus bas sont exclus).</p>}
          {!parkings ? <p className="muted">Chargement…</p> : proches.length === 0 ? <p className="muted">Aucun parking utilisable trouvé.</p> : proches.map((p, i) => (
            <div key={p.id} className="rdv-pk">
              <span className="n">{i + 1}</span>
              <div><b>{p.nom}</b><div className="muted small">{p.commune} · {p.type} · {p.km} km · ≈ {p.min} min avec bouchons · hauteur max {p.hauteur_cm ? `${(p.hauteur_cm / 100).toFixed(2).replace('.', ',')} m` : 'inconnue'} · {p.places ? `${p.places} places` : 'places ?'}</div>
                <div className="small"><span className={`chip ${SOURCE_TONE[p.statut] ?? 'grey'}`}>{STATUT_LABEL[p.statut] ?? p.statut}</span>{' '}
                  <a href={itineraireUrl(lat!, lon!, p)} target="_blank" rel="noopener noreferrer">Itinéraire</a> · <a href={streetViewUrl(p)} target="_blank" rel="noopener noreferrer">Street View</a></div></div>
              <button className="btn primary small-btn" disabled={busy || dossier.rdv_parking_id === p.id} onClick={() => void choisir(p)}>{dossier.rdv_parking_id === p.id ? 'Choisi ✓' : 'Choisir ce parking'}</button>
            </div>))}
          <p className="hint">Distances et temps estimés. Vérifie la hauteur et l’accès avant de confirmer au client.</p>
        </div>)}
      {dossier.meteo_checked_at && <p className="muted small">Dernier contrôle enregistré : {dateTimeFR(dossier.meteo_checked_at)}.</p>}
    </div>)
}
