import { useEffect, useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import GeoMap, { type GeoLine, type GeoPoint } from '../ui/GeoMap'
import { itineraire, traficDisponible } from '../tarifs/mapboxTrafic'
import { hhmm } from '../tarifs/trajetHoraire'
import { supabase } from '../supabase'
import type { Partenaire } from '../tarifs/grille'

// Vue « tournées » : pour un jour, la carte avec les arrêts numérotés (1, 2, 3…) de chaque technicien et son trajet sur les vraies routes.
export interface ArretLigne { sent_to_tech_at?: string | null; id: string; numero: string; technicien_id: string | null; client_nom: string | null; client_prenom?: string | null; date_intervention: string | null; heure_intervention: string | null; rdv_commune: string | null; rdv_lat: number | null; rdv_lon: number | null; prix_partenaire?: number | null }
interface Prof { id: string; nom: string | null; contact_id?: string | null }
const DEPOT_DEFAUT = { lat: 48.8534, lon: 2.3488 }   // technicien salarié sans fiche de départ : Paris centre
const heure = (h: string) => Number(h.slice(0, 2)) + Number(h.slice(3, 5)) / 60

export default function Tournees({ lignes, profils, couleur, jour }: { lignes: ArretLigne[]; profils: Prof[]; couleur: Record<string, string>; jour: string }) {
  const nav = useNavigate()
  const [depots, setDepots] = useState<Record<string, { lat: number; lon: number }>>({})
  const [raison, setRaison] = useState('')   // pourquoi le tracé réel manque (message de Mapbox ou « jeton absent »)
  const [routes, setRoutes] = useState<Record<string, { coords: [number, number][]; indicatif: [number, number][][]; min: number; km: number }>>({})
  const [sel, setSel] = useState<string | null>(null)

  // point de départ de chaque technicien (fiche partenaire), sinon Paris centre
  useEffect(() => {
    const ids = profils.map((p) => p.contact_id).filter(Boolean) as string[]
    if (!ids.length) return
    supabase.from('partenaires_tarif').select('contact_id,depart_lat,depart_lon').in('contact_id', ids).then(({ data }) => {
      const m: Record<string, { lat: number; lon: number }> = {}
      for (const f of (data ?? []) as Partial<Partenaire>[]) { const p = profils.find((x) => x.contact_id === f.contact_id); if (p && f.depart_lat != null && f.depart_lon != null) m[p.id] = { lat: f.depart_lat, lon: f.depart_lon } }
      setDepots(m)
    })
  }, [profils])

  // arrêts du jour, rangés par technicien puis par heure
  const tournees = useMemo(() => {
    const par = new Map<string, ArretLigne[]>()
    for (const l of lignes) if (l.date_intervention?.slice(0, 10) === jour && l.heure_intervention && l.rdv_lat != null && l.rdv_lon != null) {
      const k = l.technicien_id ?? '__none'; par.set(k, [...(par.get(k) ?? []), l])
    }
    return [...par.entries()].map(([id, arrets]) => ({ id, nom: id === '__none' ? 'Non affecté' : profils.find((p) => p.id === id)?.nom ?? 'Technicien', arrets: arrets.sort((a, b) => a.heure_intervention!.localeCompare(b.heure_intervention!)), depot: depots[id] ?? DEPOT_DEFAUT }))
      .sort((a, b) => b.arrets.length - a.arrets.length)
  }, [lignes, jour, profils, depots])

  // trajets sur les vraies routes : dépôt → arrêts → dépôt (une requête par tronçon, gardées en mémoire)
  const cle = JSON.stringify(tournees.map((t) => [t.id, t.depot, t.arrets.map((a) => [a.id, a.heure_intervention])]))
  useEffect(() => {
    let vivant = true
    ;(async () => {
      const out: typeof routes = {}
      let motif = ''
      for (const t of tournees) {
        const etapes = [t.depot, ...t.arrets.map((a) => ({ lat: a.rdv_lat!, lon: a.rdv_lon! })), t.depot], coords: [number, number][] = []
        const indicatif: [number, number][][] = []
        let min = 0, km = 0
        for (let k = 0; k < etapes.length - 1; k++) {
          const a = etapes[k]!, b = etapes[k + 1]!, h = k === 0 ? 8 : heure(t.arrets[k - 1]!.heure_intervention!) + 1.5
          try { if (!traficDisponible) throw new Error('sans jeton'); const it = await itineraire(a, b, `${jour}T${hhmm(Math.min(h, 22))}`); coords.push(...it.coords); min += it.minutes; km += it.km }
          catch (e) { indicatif.push([[a.lon, a.lat], [b.lon, b.lat]]); motif = (e as Error).message || 'erreur inconnue' }   // route réelle indisponible : segment en pointillés, jamais présenté comme un vrai tracé
        }
        out[t.id] = { coords, indicatif, min, km }
      }
      if (vivant) { setRoutes(out); setRaison(motif) }
    })().catch(() => undefined)
    return () => { vivant = false }
  }, [cle, jour]) // eslint-disable-line react-hooks/exhaustive-deps

  const points: GeoPoint[] = tournees.flatMap((t) => [
    { id: `d-${t.id}`, lat: t.depot.lat, lon: t.depot.lon, color: '#0A1B3D', r: 8, label: '⌂', title: `Départ · ${t.nom}` },
    ...t.arrets.map((a, i) => ({ id: a.id, lat: a.rdv_lat!, lon: a.rdv_lon!, color: couleur[t.id] ?? '#6B7A99', r: 11, label: String(i + 1), title: `${i + 1}. ${[a.client_prenom, a.client_nom].filter(Boolean).join(' ')} · ${hhmm(heure(a.heure_intervention!))}` })),
  ])
  const lines: GeoLine[] = tournees.filter((t) => routes[t.id]).flatMap((t) => [
    ...(routes[t.id]!.coords.length ? [{ id: t.id, color: couleur[t.id] ?? '#6B7A99', coords: routes[t.id]!.coords }] : []),
    ...routes[t.id]!.indicatif.map((c, i) => ({ id: `${t.id}-i${i}`, coords: c, alt: true })),
  ])
  const sansRoute = tournees.some((t) => (routes[t.id]?.indicatif.length ?? 0) > 0)
  const dur = (m: number) => (m >= 60 ? `${Math.floor(m / 60)} h ${String(Math.round(m % 60)).padStart(2, '0')}` : `${Math.round(m)} min`)

  if (!tournees.length) return <div className="card"><p className="muted" style={{ margin: 0 }}>Aucun rendez-vous localisé ce jour-là : choisis un autre jour.</p></div>
  return (
    <div className="tn-wrap">
      <div className="tn-carte">{sansRoute && <p className="alert-o" role="status" style={{ margin: '0 0 8px' }}>Le tracé réel des routes n’est pas disponible pour certains trajets (pointillés = ligne droite indicative).{raison ? ` Raison : ${raison}` : ''}</p>}<GeoMap fit points={points} lines={lines} selectedId={sel} onSelect={(id) => { setSel(id); const a = lignes.find((x) => x.id === id); if (a) nav(`/dossiers/${a.id}`) }} label="Tournées du jour" /></div>
      <div className="tn-liste">
        {tournees.map((t) => (
          <section key={t.id} className="tn-tournee" style={{ borderLeftColor: couleur[t.id] ?? '#9AA7B8' }}>
            <header><b>{t.nom}</b><span className="muted small">{t.arrets.length} arrêt{t.arrets.length > 1 ? 's' : ''}{routes[t.id] && routes[t.id]!.km > 0 ? ` · ≈ ${dur(routes[t.id]!.min)} de route · ${Math.round(routes[t.id]!.km)} km` : ''}</span></header>
            <ol>{t.arrets.map((a, i) => (
              <li key={a.id}><button type="button" onClick={() => nav(`/dossiers/${a.id}`)}>
                <span className="tn-num" style={{ background: couleur[t.id] ?? '#6B7A99' }}>{i + 1}</span>
                <span className="tn-txt"><b>{hhmm(heure(a.heure_intervention!))}</b> {[a.client_prenom, a.client_nom].filter(Boolean).join(' ') || a.numero}<em>{a.rdv_commune ?? ''}{a.technicien_id && !a.sent_to_tech_at ? ' · ⏳ pas encore envoyé' : ''}{a.prix_partenaire != null ? ` · ${a.prix_partenaire} €` : ''}</em></span>
              </button></li>))}</ol>
          </section>))}
      </div>
    </div>)
}
