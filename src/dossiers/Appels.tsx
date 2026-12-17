import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../supabase'
import { dateTimeFR } from './types'
import Lecteur from '../ui/Lecteur'

// « Appels » (fiche du dossier, 24/11/2026) : les appels Ringover échangés avec le numéro du client, avec l'enregistrement à écouter
// sur place. Lus à la demande par la fonction « ringover » (personnel connecté) ; rien n'est stocké dans le CRM.
interface Appel { id: string; le: string; sens: 'entrant' | 'sortant'; etat: string; decroche: boolean; duree: number | null; par: string; enregistrement: string | null; messagerie: string | null }
const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/ringover`
const duree = (s: number | null) => (s == null ? '' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')}`)

export default function Appels({ dossierId, telephone }: { dossierId: string; telephone: string | null }) {
  const [appels, setAppels] = useState<Appel[] | null>(null)
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const lire = useCallback(async () => {
    setBusy(true); setErr('')
    try {
      const { data } = await supabase.auth.getSession()
      const token = data.session?.access_token
      if (!token) throw new Error('Non connecté.')
      const r = await fetch(FN, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'appels', dossier: dossierId }), cache: 'no-store' })
      const j = (await r.json().catch(() => ({}))) as { appels?: Appel[]; error?: string }
      if (!r.ok) throw new Error(j.error ?? 'Appels indisponibles.')
      setAppels(j.appels ?? [])
    } catch (e) { setErr(e instanceof TypeError ? 'Connexion impossible. Vérifiez votre réseau.' : (e as Error).message) }
    setBusy(false)
  }, [dossierId])
  useEffect(() => { void lire() }, [lire, telephone])

  if (!telephone?.trim()) return <p className="muted small">Pas de numéro de téléphone sur ce dossier : aucun appel à afficher.</p>
  return (
    <div className="appels">
      <div className="appels-tete">
        <span className="muted small">Appels Ringover avec le {telephone} (60 derniers jours)</span>
        <button type="button" className="btn small" disabled={busy} onClick={() => void lire()}>{busy ? '…' : '↻ Actualiser'}</button>
      </div>
      {err && <p className="error" role="alert">{err}</p>}
      {!appels && !err && <p className="muted small">Chargement…</p>}
      {appels && appels.length === 0 && <p className="muted small">Aucun appel avec ce numéro pour l’instant.</p>}
      <ul className="appels-liste">
        {(appels ?? []).map((a) => (
          <li key={a.id} className="appel">
            <div className="appel-ligne">
              <b>{a.sens === 'entrant' ? '📲 Appel reçu' : '📞 Appel passé'}</b>
              <span className={`chip ${a.decroche ? 'green' : 'amber'}`}>{a.etat}</span>
              <span className="muted small">{dateTimeFR(a.le)}{a.duree ? ` · ${duree(a.duree)}` : ''}{a.par ? ` · ${a.par}` : ''}</span>
            </div>
            {a.enregistrement && <Lecteur src={a.enregistrement} label="Enregistrement de l’appel" />}
            {a.messagerie && <div><span className="muted small">Message vocal</span><Lecteur src={a.messagerie} label="Message vocal" /></div>}
            {a.decroche && !a.enregistrement && <span className="muted small">Pas d’enregistrement pour cet appel.</span>}
          </li>
        ))}
      </ul>
    </div>
  )
}
