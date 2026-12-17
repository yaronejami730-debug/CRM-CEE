import { useState } from 'react'
import { jourParis, parisVersDate, quandFr } from '../../supabase/functions/_shared/rappel-temps.ts'
import PrevenirClient from './PrevenirClient'
import DateChamp from '../ui/DateChamp'

// Rappel du client en deux touches (24/11/2026) : un jour, une heure, « Programmer ». Le client reçoit tout de suite un e-mail de
// confirmation, puis un e-mail 15 minutes avant ; le bureau est prévenu au même moment. Utilisé par le CRM et par le lien /saisie
// (chacun fournit sa façon d'appeler le serveur).
export interface RappelLigne { id: string; quand: string; cree_par_nom: string | null; confirmation_canal: string | null; annule_at: string | null }
type Resultat = { email: boolean; sansEmail: boolean; silencieux?: boolean }



export default function RappelRapide({ rappels, email, onProgrammer, onAnnuler }: {
  rappels: RappelLigne[]; email: string | null
  onProgrammer: (iso: string, prevenir: boolean) => Promise<Resultat>; onAnnuler: (id: string) => Promise<void>
}) {
  const maintenant = new Date(), auj = jourParis(maintenant)
  const [jour, setJour] = useState(auj)
  const [heure, setHeure] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null)
  const [prevenir, setPrevenir] = useState(!!(email ?? '').trim())
  const prochain = rappels.filter((r) => !r.annule_at && new Date(r.quand).getTime() > maintenant.getTime() - 30 * 60_000).sort((a, b) => a.quand.localeCompare(b.quand))[0]

  async function programmer(d: Date | null) {
    if (!d) return
    setBusy(true); setMsg(null)
    try {
      const p = prevenir && !!(email ?? '').trim()
      const r = await onProgrammer(d.toISOString(), p)
      setMsg({ ok: true, t: `Rappel programmé ${quandFr(d, new Date())}. ${!p || r.silencieux ? 'Client non prévenu : seul le bureau sera notifié.' : r.email ? 'Confirmation envoyée au client par e-mail ✓' : r.sansEmail ? 'Pas d’e-mail sur le dossier : le client n’a pas reçu de confirmation.' : 'L’e-mail de confirmation n’a pas pu partir.'}` })
      setHeure('')
    } catch (e) { setMsg({ ok: false, t: (e as Error).message || 'Rappel non programmé. Réessayez.' }) }
    setBusy(false)
  }

  return (
    <div className="rappel">
      {prochain && (
        <div className="rappel-prochain">
          <span>📞 Rappel prévu <b>{quandFr(new Date(prochain.quand), maintenant)}</b>{prochain.cree_par_nom ? <span className="muted small"> · par {prochain.cree_par_nom}</span> : null}
            {prochain.confirmation_canal === 'email' ? <span className="muted small"> · client prévenu par e-mail</span> : <span className="muted small"> · {prochain.confirmation_canal === 'echec' ? 'e-mail de confirmation non parti' : 'client non prévenu'}</span>}</span>
          <button type="button" className="btn small" disabled={busy} onClick={async () => { setBusy(true); try { await onAnnuler(prochain.id); setMsg({ ok: true, t: 'Rappel annulé.' }) } catch (e) { setMsg({ ok: false, t: (e as Error).message }) } setBusy(false) }}>Annuler</button>
        </div>
      )}
      <PrevenirClient valeur={prevenir} onChange={setPrevenir} email={email} disabled={busy} />
      {/* 16/12/2026 (propriétaire) : juste le jour et l'heure, sans suggestions */}
      <div className="rappel-simple">
        <label><span>Jour</span><DateChamp value={jour} min={auj} disabled={busy} onChange={(v) => { setJour(v); setMsg(null) }} /></label>
        <label><span>Heure</span><input type="time" value={heure} step={300} disabled={busy} onChange={(e) => { setHeure(e.target.value); setMsg(null) }} /></label>
      </div>
      <button type="button" className="btn primary rappel-go" disabled={busy || !jour || !heure} onClick={() => {
        const d = parisVersDate(jour, heure.slice(0, 5))
        if (!d || d.getTime() < Date.now() + 60_000) { setMsg({ ok: false, t: 'Choisissez une date et une heure à venir.' }); return }
        void programmer(d)
      }}>{busy ? '…' : heure ? `📞 Programmer le rappel · ${quandFr(parisVersDate(jour, heure.slice(0, 5)) ?? new Date(), maintenant)}` : 'Choisissez une heure'}</button>
      <p className="muted small" style={{ margin: 0 }}>{prevenir && email ? `Le client reçoit une confirmation par e-mail (${email}), puis un rappel 15 minutes avant. Vous êtes prévenus dans l’app au même moment.` : 'Le client ne reçoit rien : seul le bureau est prévenu 15 minutes avant.'}</p>
      {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
    </div>
  )
}
