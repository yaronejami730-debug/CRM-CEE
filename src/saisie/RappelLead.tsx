import { useState } from 'react'
import PrevenirClient from '../rappel/PrevenirClient'
import { DateHeureChamp } from '../ui/DateChamp'

// Lead « À rappeler » (02/12/2026, demande du propriétaire) : on choisit la date et l'heure du rappel ; la liste l'affiche
// et le bureau reçoit une notification à cette heure-là (fonction « rappels »). Même composant dans la saisie et le CRM.

const pad = (n: number) => String(n).padStart(2, '0')
/** valeur d'un <input type="datetime-local"> (heure locale) */
export const versLocal = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
const a = (base: Date, jours: number, h: number, m = 0) => { const d = new Date(base); d.setDate(d.getDate() + jours); d.setHours(h, m, 0, 0); return d }

/** Raccourcis : dans 1 h (arrondi au quart d'heure), ce soir 18 h, demain 10 h, demain 14 h */
export function raccourcis(now = new Date()): { nom: string; quand: Date }[] {
  const h1 = new Date(now.getTime() + 3600_000); h1.setMinutes(Math.ceil(h1.getMinutes() / 15) * 15, 0, 0)
  const l = [{ nom: 'Dans 1 h', quand: h1 }]
  if (now.getHours() < 17) l.push({ nom: 'Ce soir 18 h', quand: a(now, 0, 18) })
  l.push({ nom: 'Demain 10 h', quand: a(now, 1, 10) }, { nom: 'Demain 14 h', quand: a(now, 1, 14) })
  return l
}

/** « Aujourd'hui 14 h 30 », « Demain 10 h 00 », « jeu. 4 déc. 9 h 00 » */
export function quandRappel(iso: string, now = new Date()): string {
  const d = new Date(iso), h = `${d.getHours()} h ${pad(d.getMinutes())}`
  const j = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime()
  const ecart = Math.round((j(d) - j(now)) / 86400_000)
  if (ecart === 0) return `Aujourd’hui ${h}`
  if (ecart === 1) return `Demain ${h}`
  if (ecart === -1) return `Hier ${h}`
  return `${d.toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' })} ${h}`
}

/** Pastille affichée sous le statut : rouge quand l'heure est passée */
export function PastilleRappel({ iso, onClick }: { iso: string; onClick?: () => void }) {
  const passe = new Date(iso).getTime() <= Date.now()
  return <button type="button" className={`ld-rappel${passe ? ' passe' : ''}`} title={passe ? 'L’heure du rappel est passée : rappelez maintenant' : 'Modifier la date du rappel'} onClick={(e) => { e.stopPropagation(); onClick?.() }}>📅 {quandRappel(iso)}{passe ? ' · à rappeler' : ''}</button>
}

// 12/12/2026 : email fourni (≠ undefined) → case « Prévenir le client ? » (sinon rappel interne, comme avant)
export default function RappelLead({ nom, valeur, email, onValider, onFermer }: { nom: string; valeur?: string | null; email?: string | null; onValider: (iso: string, prevenir: boolean) => Promise<void>; onFermer: () => void }) {
  const [prevenir, setPrevenir] = useState(false)
  const [v, setV] = useState(() => versLocal(valeur && new Date(valeur).getTime() > Date.now() ? new Date(valeur) : raccourcis()[0]!.quand))
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  async function ok() {
    const d = new Date(v)
    if (!v || Number.isNaN(d.getTime())) { setErr('Choisissez la date et l’heure.'); return }
    if (d.getTime() < Date.now() - 60_000) { setErr('Cette heure est déjà passée.'); return }
    setBusy(true); setErr('')
    try { await onValider(d.toISOString(), email !== undefined && prevenir && !!(email ?? '').trim()); onFermer() } catch (e) { setErr((e as Error).message || 'Enregistrement impossible.') }
    setBusy(false)
  }
  return (
    <div className="ld-rp-fond" role="presentation" onClick={(e) => { e.stopPropagation(); if (!busy) onFermer() }}>
      <div className="ld-rp" role="dialog" aria-modal="true" aria-label="Date du rappel" onClick={(e) => e.stopPropagation()}>
        <h3>📅 À rappeler</h3>
        <p className="muted">{nom} : quand faut-il rappeler ? Vous recevrez une notification à cette heure-là.</p>
        <div className="ld-rp-vite">{raccourcis().map((r) => <button type="button" key={r.nom} className={versLocal(r.quand) === v ? 'on' : ''} onClick={() => setV(versLocal(r.quand))}>{r.nom}</button>)}</div>
        <label className="ld-rp-champ">Date et heure<DateHeureChamp value={v} min={versLocal(new Date())} step={300} onChange={(v) => setV(v)} /></label>
        {email !== undefined && <PrevenirClient valeur={prevenir} onChange={setPrevenir} email={email} disabled={busy} lead />}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="ld-rp-act"><button type="button" className="btn ghost" disabled={busy} onClick={onFermer}>Annuler</button><button type="button" className="btn primary" disabled={busy} onClick={() => void ok()}>{busy ? 'Enregistrement…' : 'Programmer le rappel'}</button></div>
      </div>
    </div>
  )
}
