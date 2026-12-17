import { useMemo, useState } from 'react'
import { quandRappel, versLocal } from './RappelLead'
import { DateHeureChamp } from '../ui/DateChamp'

// Rendez-vous de principe (09/12/2026, SQL 143, demande du propriétaire) : depuis l'agenda de la saisie, on note un jour et une heure
// convenus avec le client, même sans les documents (le lien est déjà parti). Interne : rien n'est envoyé au client ni au technicien.
// Le CRM l'affiche dans le dossier (« un rendez-vous de principe a déjà été pris ») ; l'envoi au technicien ne change pas.

export interface DossierPrincipe { id: string; numero: string | null; client_prenom: string | null; client_nom: string | null; client_telephone: string | null; plaque?: string | null; marque?: string | null; modele?: string | null; rdv_principe_at?: string | null; date_intervention?: string | null }

const pad = (n: number) => String(n).padStart(2, '0')
const demain9h = () => { const d = new Date(); d.setDate(d.getDate() + 1); d.setHours(9, 0, 0, 0); return d }
const nomDe = (d: DossierPrincipe) => [d.client_prenom, d.client_nom].filter(Boolean).join(' ') || d.client_telephone || d.numero || 'Client'

export default function RdvPrincipe({ dossiers, onValider, onFermer }: { dossiers: DossierPrincipe[] | null; onValider: (id: string, iso: string | null) => Promise<void>; onFermer: () => void }) {
  const [q, setQ] = useState('')
  const [choix, setChoix] = useState<DossierPrincipe | null>(null)
  const [v, setV] = useState(() => versLocal(demain9h()))
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const liste = useMemo(() => {
    const t = q.trim().toLowerCase().replace(/[\s-]/g, '')
    return (dossiers ?? []).filter((d) => !t || [d.client_prenom, d.client_nom, d.client_telephone, d.numero, d.plaque].join(' ').toLowerCase().replace(/[\s-]/g, '').includes(t)).slice(0, 30)
  }, [dossiers, q])
  async function ok(effacer = false) {
    if (!choix) return
    const d = new Date(v)
    if (!effacer && (!v || Number.isNaN(d.getTime()))) { setErr('Choisissez la date et l’heure.'); return }
    setBusy(true); setErr('')
    try { await onValider(choix.id, effacer ? null : d.toISOString()); onFermer() } catch (e) { setErr((e as Error).message || 'Enregistrement impossible.') }
    setBusy(false)
  }
  return (
    <div className="ld-rp-fond" role="presentation" onClick={() => { if (!busy) onFermer() }}>
      <div className="ld-rp rdvp" role="dialog" aria-modal="true" aria-label="Rendez-vous de principe" onClick={(e) => e.stopPropagation()}>
        <h3>🤝 Rendez-vous de principe</h3>
        <p className="muted">Le jour et l’heure convenus avec le client, même si on n’a pas encore ses documents. <b>Interne</b> : rien n’est envoyé au client ni au technicien.</p>
        {!choix ? <>
          <input type="search" className="rdvp-q" autoFocus value={q} placeholder="🔎 Nom, téléphone, plaque, n° de dossier…" aria-label="Chercher le dossier" onChange={(e) => setQ(e.target.value)} />
          <div className="rdvp-liste" role="listbox" aria-label="Dossiers">
            {dossiers === null && <p className="muted">Chargement…</p>}
            {dossiers !== null && liste.length === 0 && <p className="muted">Aucun dossier. Le lien doit déjà avoir été envoyé au client (dossier créé).</p>}
            {liste.map((d) => <button type="button" role="option" aria-selected={false} key={d.id} className="rdvp-l" onClick={() => { setChoix(d); if (d.rdv_principe_at) setV(versLocal(new Date(d.rdv_principe_at))) }}>
              <b>{nomDe(d)}</b><small>{[d.numero, d.plaque, [d.marque, d.modele].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}</small>
              {d.rdv_principe_at && <em>🤝 {quandRappel(d.rdv_principe_at)}</em>}
            </button>)}
          </div>
        </> : <>
          <div className="rdvp-choisi"><span><b>{nomDe(choix)}</b><small>{[choix.numero, choix.plaque].filter(Boolean).join(' · ')}</small></span><button type="button" className="btn ghost" disabled={busy} onClick={() => setChoix(null)}>Changer</button></div>
          <label className="ld-rp-champ">Date et heure du rendez-vous<DateHeureChamp value={v} step={900} onChange={(v) => setV(v)} /></label>
          {v && !Number.isNaN(new Date(v).getTime()) && <p className="rdvp-resume">🤝 {quandRappel(new Date(v).toISOString())} · {pad(new Date(v).getDate())}/{pad(new Date(v).getMonth() + 1)}</p>}
        </>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="ld-rp-act">
          <button type="button" className="btn ghost" disabled={busy} onClick={onFermer}>Annuler</button>
          {choix?.rdv_principe_at && <button type="button" className="btn ghost" disabled={busy} onClick={() => void ok(true)}>Retirer</button>}
          <button type="button" className="btn primary" disabled={busy || !choix} onClick={() => void ok()}>{busy ? 'Enregistrement…' : 'Noter le rendez-vous'}</button>
        </div>
      </div>
    </div>
  )
}
