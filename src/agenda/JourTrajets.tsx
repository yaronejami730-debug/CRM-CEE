import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { proposerAdresses } from '../lib/adresseSuggest'

// Agenda (25/11/2026) : un jour cliqué → ses rendez-vous dans l'ordre de l'heure, et entre deux rendez-vous la distance et le temps
// de trajet ESTIMÉS (à vol d'oiseau × 1,35, à 28 km/h de moyenne en Île-de-France). Pour le bureau seulement : jamais montré au technicien
// ni au calibreur. Adresse sans coordonnées : cherchée une fois dans la Géoplateforme (IGN), comme la saisie d'adresse.
export interface RdvJour { id: string; numero?: string | null; client_prenom?: string | null; client_nom?: string | null; heure_intervention?: string | null
  rdv_adresse?: string | null; client_adresse?: string | null; rdv_commune?: string | null; rdv_lat?: number | null; rdv_lon?: number | null; tech?: string }
type Pt = { lat: number; lon: number } | null
const CACHE = new Map<string, Pt>()
const km = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
  const r = Math.PI / 180, x = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lon - a.lon) * r) / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(x)) * 1.35
}
const minutes = (k: number) => Math.round((k / 28) * 60 + 5)
const fmtMin = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`)
const adresse = (r: RdvJour) => r.rdv_adresse || r.client_adresse || r.rdv_commune || ''

export default function JourTrajets({ titre, rdvs, onFermer, onOuvrir }: { titre: string; rdvs: RdvJour[]; onFermer: () => void; onOuvrir?: (id: string) => void }) {
  const nav = useNavigate()
  const [pts, setPts] = useState<Record<string, Pt>>({})
  // clé stable : le tableau est recréé à chaque rendu de l'agenda (sinon le calcul repartirait sans fin)
  const cle = rdvs.map((r) => `${r.id}|${adresse(r)}|${r.rdv_lat ?? ''}`).join(';')
  useEffect(() => {
    let vivant = true
    void (async () => {
      const out: Record<string, Pt> = {}
      for (const r of rdvs) {
        if (r.rdv_lat != null && r.rdv_lon != null) { out[r.id] = { lat: r.rdv_lat, lon: r.rdv_lon }; continue }
        const a = adresse(r); if (!a) { out[r.id] = null; continue }
        if (!CACHE.has(a)) { try { const p = (await proposerAdresses(a, 1))[0]; CACHE.set(a, p ? { lat: p.lat, lon: p.lon } : null) } catch { CACHE.set(a, null) } }
        out[r.id] = CACHE.get(a) ?? null
      }
      if (vivant) setPts(out)
    })()
    return () => { vivant = false }
  }, [cle]) // eslint-disable-line react-hooks/exhaustive-deps
  let totalKm = 0, totalMin = 0
  const etapes = rdvs.map((r, i) => {
    const p = pts[r.id], q = i > 0 ? pts[rdvs[i - 1]!.id] : null
    const d = p && q ? km(q, p) : null
    if (d != null) { totalKm += d; totalMin += minutes(d) }
    return { r, d }
  })
  return (
    <div className="jt">
      <div className="jt-tete"><div><b>{titre}</b><small>{rdvs.length} rendez-vous{totalKm ? ` · environ ${Math.round(totalKm)} km et ${fmtMin(totalMin)} de route au total` : ''}</small></div>
        <button type="button" className="btn small" onClick={onFermer}>Fermer</button></div>
      {etapes.map(({ r, d }, i) => (
        <div key={r.id}>
          {i > 0 && <div className="jt-trajet">{d == null ? (Object.keys(pts).length ? '🚗 trajet inconnu (adresse manquante)' : '🚗 calcul…') : `🚗 ~${Math.round(d)} km · ~${fmtMin(minutes(d))}`}</div>}
          <button type="button" className="jt-rdv" onClick={() => (onOuvrir ? onOuvrir(r.id) : nav(`/dossiers/${r.id}`))}>
            <span className="jt-h">{r.heure_intervention ? r.heure_intervention.slice(0, 5).replace(':', 'h') : '—'}</span>
            <span className="jt-c"><b>{[r.client_prenom, r.client_nom].filter(Boolean).join(' ') || r.numero}</b><span className="muted small">{adresse(r) || 'Adresse à renseigner'}</span>{r.tech && <span className="small">🔧 {r.tech}</span>}</span>
          </button>
        </div>))}
      <p className="muted small" style={{ margin: '8px 0 0' }}>Estimations pour le bureau seulement (vol d’oiseau corrigé, circulation moyenne). Le technicien et le calibreur ne les voient pas.</p>
    </div>
  )
}
