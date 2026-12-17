// 17/12/2026 (Eco Habitat) : la pose de la pompe à chaleur, fixée par le CRM en un geste : date, heure d'arrivée, poseur.
// Pas de créneau de 2 h (c'était le pare-brise) : une pose PAC prend la journée. Pas d'accord demandé au poseur : le rendez-vous
// est confirmé d'office. Technicien + date + heure → étape « Pose planifiée » automatiquement (SQL 114 / 172).
import { useEffect, useState } from 'react'
import { supabase } from '../supabase'
import type { Dossier } from './types'

type Poseur = { id: string; label: string }
type D = Dossier & { tech_contact_id?: string | null; heure_intervention?: string | null }
const HEURES = ['07:30', '08:00', '08:30', '09:00', '09:30', '10:00', '13:30', '14:00']
/** Fin indicative de la pose : la journée (8 h après l'arrivée, au plus tard 19 h). */
export const finPose = (h: string) => { const [a, b] = h.split(':').map(Number); const m = Math.min((a ?? 8) * 60 + (b ?? 0) + 8 * 60, 19 * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}` }
const dateFr = (iso: string) => new Date(`${iso}T12:00:00`).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' })

export default function PoseCee({ dossier, onChange }: { dossier: Dossier; onChange: () => void }) {
  const d = dossier as D
  const [poseurs, setPoseurs] = useState<Poseur[]>([])
  const [date, setDate] = useState(d.date_intervention?.slice(0, 10) ?? '')
  const [heure, setHeure] = useState(d.heure_intervention?.slice(0, 5) ?? '08:00')
  const [poseur, setPoseur] = useState(d.tech_contact_id ?? '')
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { setDate(d.date_intervention?.slice(0, 10) ?? ''); setHeure(d.heure_intervention?.slice(0, 5) ?? '08:00'); setPoseur(d.tech_contact_id ?? '') }, [d.id, d.date_intervention, d.heure_intervention, d.tech_contact_id])
  useEffect(() => {
    void supabase.from('contacts').select('id,prenom,nom,entreprise').in('type', ['Technicien', 'Partenaire technicien']).neq('statut', 'Inactif').order('entreprise').order('nom')
      .then(({ data }) => setPoseurs(((data ?? []) as { id: string; prenom: string | null; nom: string | null; entreprise: string | null }[])
        .map((c) => ({ id: c.id, label: c.entreprise || [c.prenom, c.nom].filter(Boolean).join(' ') || 'Poseur' }))))
  }, [])

  const fixee = !!(d.date_intervention && d.tech_contact_id)
  async function fixer(e: React.FormEvent) {
    e.preventDefault()
    if (!date) return setMsg({ ok: false, t: 'Choisissez la date de pose.' })
    if (!poseur) return setMsg({ ok: false, t: 'Choisissez le poseur.' })
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('dossiers').update({
      date_intervention: date, heure_intervention: heure, heure_fin_intervention: finPose(heure), creneau: 'Journée', tech_contact_id: poseur,
    }).eq('id', d.id)
    setBusy(false)
    if (error) return setMsg({ ok: false, t: 'Enregistrement impossible. Réessayez.' })
    setMsg({ ok: true, t: 'Pose fixée et confirmée ✓' })
    onChange()
  }
  async function retirer() {
    setBusy(true); setMsg(null)
    const { error } = await supabase.from('dossiers').update({ date_intervention: null, heure_intervention: null, heure_fin_intervention: null, creneau: null }).eq('id', d.id)
    setBusy(false)
    if (error) return setMsg({ ok: false, t: 'Impossible de retirer la date.' })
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
      <p className="muted small">Pose à la journée. Le poseur n’a rien à accepter : la date est confirmée dès l’enregistrement.</p>
      <div className="row">
        <button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : fixee ? 'Modifier la pose' : 'Fixer la pose'}</button>
        {fixee && <button type="button" className="btn" disabled={busy} onClick={() => void retirer()}>Retirer la date</button>}
        {msg && <span className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</span>}
      </div>
    </form>
  )
}
