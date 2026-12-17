// 17/12/2026 (Eco Habitat) : la pose de la pompe à chaleur, fixée par le CRM en un geste : date, heure d'arrivée, poseur.
// Pas de créneau de 2 h (c'était le pare-brise) : une pose PAC prend la journée. Pas d'accord demandé au poseur : le rendez-vous
// est confirmé d'office. Technicien + date + heure → étape « Pose planifiée » automatiquement (SQL 114 / 172).
import { useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import type { Dossier } from './types'
import { distKm } from '../rdv/suggestions'

// Distances indicatives (17/12/2026) : à vol d'oiseau × 1,3 ≈ route. Géocodage IGN (data.geopf.fr, déjà autorisé), gardé en mémoire.
type Pt = { lat: number; lon: number }
const geoCache = new Map<string, Promise<Pt | null>>()
function geocode(q: string): Promise<Pt | null> {
  const k = q.trim().toLowerCase()
  if (!k) return Promise.resolve(null)
  if (!geoCache.has(k)) geoCache.set(k, fetch(`https://data.geopf.fr/geocodage/search?q=${encodeURIComponent(q)}&limit=1`)
    .then((r) => (r.ok ? r.json() : null)).then((j) => { const c = j?.features?.[0]?.geometry?.coordinates; return c ? { lon: c[0], lat: c[1] } : null }).catch(() => null))
  return geoCache.get(k)!
}
const route = (a: Pt, b: Pt) => Math.round(distKm(a, b) * 1.3)
type Autre = { id: string; numero: string | null; client_nom: string | null; client_adresse: string | null; date_intervention: string; heure_intervention: string | null; rdv_lat: number | null; rdv_lon: number | null }
type Ligne = { cle: string; titre: string; km: number | null }
type Poseur = { id: string; label: string; ville: string | null }
/** Accès aux données : le CRM (Supabase, session) ou l'écran saisie/CRM par code (fonction saisie-dossier). */
export interface PoseApi {
  poseurs: () => Promise<Poseur[]>
  autres: (poseur: string, date: string) => Promise<Autre[]>
  enregistrer: (v: { date: string; heure: string; fin: string; poseur: string } | null) => Promise<boolean>
}
const plage = (date: string) => { const j = new Date(`${date}T12:00:00`), du = new Date(j), au = new Date(j); du.setDate(j.getDate() - 3); au.setDate(j.getDate() + 3); return [du.toISOString().slice(0, 10), au.toISOString().slice(0, 10)] }
export const apiSupabase = (id: string): PoseApi => ({
  poseurs: async () => {
    const { data } = await supabase.from('contacts').select('id,prenom,nom,entreprise,ville').in('type', ['Technicien', 'Partenaire technicien']).neq('statut', 'Inactif').order('entreprise').order('nom')
    return ((data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null; ville: string | null }[])
      .map((c) => ({ id: c.id, label: c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') || 'Poseur', ville: c.ville }))
  },
  autres: async (poseur, date) => {
    const [du, au] = plage(date)
    const { data } = await supabase.from('dossiers').select('id,numero,client_nom,client_adresse,date_intervention,heure_intervention,rdv_lat,rdv_lon')
      .eq('tech_contact_id', poseur).neq('id', id).gte('date_intervention', du).lte('date_intervention', au + 'T23:59').order('date_intervention')
    return (data ?? []) as Autre[]
  },
  enregistrer: async (v) => {
    const { error } = await supabase.from('dossiers').update(v ? { date_intervention: v.date, heure_intervention: v.heure, heure_fin_intervention: v.fin, creneau: 'Journée', tech_contact_id: v.poseur }
      : { date_intervention: null, heure_intervention: null, heure_fin_intervention: null, creneau: null }).eq('id', id)
    return !error
  },
})

function Distances({ d, date, poseur, depart, api }: { d: D; date: string; poseur: string; depart: string | null; api: PoseApi }) {
  const [lignes, setLignes] = useState<Ligne[] | null>(null)
  useEffect(() => {
    if (!date || !poseur) { setLignes(null); return }
    let vivant = true
    void (async () => {
      const ici = d.rdv_lat != null && d.rdv_lon != null ? { lat: d.rdv_lat, lon: d.rdv_lon } : await geocode(d.client_adresse ?? '')
      const data = await api.autres(poseur, date).catch(() => [] as Autre[])
      const out: Ligne[] = []
      if (depart) { const p = await geocode(depart); out.push({ cle: 'dep', titre: `Depuis le point de départ du poseur (${depart})`, km: ici && p ? route(p, ici) : null }) }
      for (const a of data) {
        const p = a.rdv_lat != null && a.rdv_lon != null ? { lat: a.rdv_lat, lon: a.rdv_lon } : await geocode(a.client_adresse ?? '')
        out.push({ cle: a.id, titre: `${new Date(a.date_intervention).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} · ${a.numero ?? ''} ${a.client_nom ?? ''} · ${a.client_adresse ?? 'adresse ?'}`, km: ici && p ? route(p, ici) : null })
      }
      if (vivant) setLignes(out)
    })()
    return () => { vivant = false }
  }, [d.id, d.client_adresse, d.rdv_lat, d.rdv_lon, date, poseur, depart, api])
  if (!lignes) return null
  return (
    <div className="pose-dist">
      <b>📏 Distances (indicatif, ≈ route)</b>
      {!d.client_adresse && d.rdv_lat == null && <p className="muted small">Adresse du logement manquante : distances impossibles.</p>}
      {lignes.length === 0 ? <p className="muted small">Aucune autre pose de ce poseur 3 jours avant ou après.</p> :
        <ul>{lignes.map((l) => <li key={l.cle}><span>{l.titre}</span><b>{l.km == null ? '—' : `≈ ${l.km} km`}</b></li>)}</ul>}
    </div>
  )
}

type D = Dossier & { tech_contact_id?: string | null; heure_intervention?: string | null; rdv_lat?: number | null; rdv_lon?: number | null }
const HEURES = ['07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '13:30', '14:00']
/** Fin indicative de la pose : la journée (8 h après l'arrivée, au plus tard 19 h). */
export const finPose = (h: string) => { const [a, b] = h.split(':').map(Number); const m = Math.min((a ?? 8) * 60 + (b ?? 0) + 8 * 60, 19 * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const dateFr = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

export default function PoseCee({ dossier, onChange, api: apiDonnee }: { dossier: Dossier; onChange: () => void; api?: PoseApi }) {
  const d = dossier as D
  const api = useMemo(() => apiDonnee ?? apiSupabase(d.id), [apiDonnee, d.id])
  const [poseurs, setPoseurs] = useState<Poseur[]>([])
  const [date, setDate] = useState(d.date_intervention?.slice(0, 10) ?? '')
  const [heure, setHeure] = useState(d.heure_intervention?.slice(0, 5) ?? '08:00')
  const [poseur, setPoseur] = useState(d.tech_contact_id ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDate(d.date_intervention?.slice(0, 10) ?? ''); setHeure(d.heure_intervention?.slice(0, 5) ?? '08:00'); setPoseur(d.tech_contact_id ?? '') }, [d.id, d.date_intervention, d.heure_intervention, d.tech_contact_id])
  useEffect(() => {
    void api.poseurs().then(setPoseurs).catch(() => setPoseurs([]))
  }, [api])

  const fixee = !!(d.date_intervention && d.tech_contact_id)
  async function fixer(e: React.FormEvent) {
    e.preventDefault()
    if (!date) return setMsg({ ok: false, t: 'Choisissez la date de pose.' })
    if (!poseur) return setMsg({ ok: false, t: 'Choisissez le poseur.' })
    setBusy(true); setMsg(null)
    const ok = await api.enregistrer({ date, heure, fin: finPose(heure), poseur }).catch(() => false)
    setBusy(false)
    if (!ok) return setMsg({ ok: false, t: 'Enregistrement impossible. Réessayez.' })
    setMsg({ ok: true, t: 'Pose fixée et confirmée ✓' })
    onChange()
  }
  async function retirer() {
    setBusy(true); setMsg(null)
    const ok = await api.enregistrer(null).catch(() => false)
    setBusy(false)
    if (!ok) return setMsg({ ok: false, t: 'Impossible de retirer la date.' })
    setMsg({ ok: true, t: 'Date de pose retirée.' })
    onChange()
  }

  return (
    <form className="dform pose-cee" onSubmit={fixer}>
      {fixee && <p className="pose-ok">✅ Pose le <b>{dateFr(d.date_intervention!.slice(0, 10))}</b>{d.heure_intervention ? <> à <b>{d.heure_intervention.slice(0, 5)}</b></> : null} avec <b>{poseurs.find((p) => p.id === d.tech_contact_id)?.label ?? 'le poseur'}</b> · confirmée</p>}
      <div className="cp-grille">
        <label>Date de pose<input type="date" value={date} onChange={(e) => { setDate(e.target.value); setMsg(null) }} /></label>
        <label>Arrivée du poseur<select value={heure} onChange={(e) => setHeure(e.target.value)}>{HEURES.map((h) => <option key={h} value={h}>{h}</option>)}</select></label>
        <label>Poseur<select value={poseur} onChange={(e) => { setPoseur(e.target.value); setMsg(null) }}>
          <option value="">— Choisir —</option>
          {poseur && !poseurs.some((p) => p.id === poseur) && <option value={poseur}>Poseur actuel</option>}
          {poseurs.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</select></label>
      </div>
      {!poseurs.length && <p className="muted small">Aucun poseur : ajoutez-le dans « Équipe » (type Technicien).</p>}
      <Distances api={api} d={d} date={date} poseur={poseur} depart={poseurs.find((p) => p.id === poseur)?.ville ?? null} />
      <p className="muted small">Pose à la journée. Le poseur n’a rien à accepter : la date est confirmée dès l’enregistrement.</p>
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : fixee ? 'Modifier la pose' : 'Fixer la pose'}</button>
        {fixee && <button type="button" className="btn" disabled={busy} onClick={() => void retirer()}>Retirer la date</button>}
        {msg && <span className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</span>}
      </div>
    </form>
  )
}
