// 15/12/2026 (propriétaire) : « Prendre rendez-vous » (CRM et saisie). La cession de créance se voit AVANT (pastille), et si elle n'est pas
// signée ou pas renseignée, le bouton pose la question et rappelle la phrase à dire au client : on lui fait signer la cession d'abord.
import { useCallback, useEffect, useRef, useState } from 'react'

export interface CessionApi { lire: () => Promise<{ signee: boolean | null }>; repondre: (v: boolean) => Promise<void> }

export default function PriseRdvBouton({ api, cle, onAller }: { api: CessionApi; cle: string; onAller: () => void }) {
  const apiRef = useRef(api); apiRef.current = api   // relu seulement quand le dossier change (cle), pas à chaque affichage
  const [signee, setSignee] = useState<boolean | null | undefined>(undefined)
  const [ouvert, setOuvert] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const lire = useCallback(() => { apiRef.current.lire().then((r) => setSignee(r.signee), () => setSignee(null)) }, [cle])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { lire(); const f = () => lire(); window.addEventListener('cession-maj', f); return () => window.removeEventListener('cession-maj', f) }, [lire])

  const repondre = async (v: boolean) => {
    setBusy(true); setErr('')
    try { await apiRef.current.repondre(v); setSignee(v); window.dispatchEvent(new Event('cession-maj')); setOuvert(false); onAller() }   // 15/12/2026 : « Non » ne bloque plus, on va quand même aux créneaux
    catch (e) { setErr((e as Error).message) } finally { setBusy(false) }
  }
  const pastille = signee === true ? ['ok', '✍️ Cession signée'] : signee === false ? ['non', '✍️ Cession non signée'] : ['vide', '✍️ Cession : à demander']

  return <>
    <button type="button" className={`cession-pastille ${pastille[0]}`} title="Cession de créance" onClick={() => setOuvert(true)}>{signee === undefined ? '✍️ …' : pastille[1]}</button>
    <button type="button" className="btn small btn-prendre-rdv" onClick={() => onAller()}>📅 Prendre rendez-vous</button>{/* 16/12/2026 : on va droit au bloc, qui demande d'abord l'adresse d'intervention, puis la cession */}
    {ouvert && <div className="ld-rp-fond" role="presentation" onClick={() => !busy && setOuvert(false)}>
      <div className="ld-rp cession-modal" role="dialog" aria-modal="true" aria-label="Cession de créance" onClick={(e) => e.stopPropagation()}>
        <h3>✍️ La cession de créance est-elle signée ?</h3>
        {signee === false
          ? <div className="cession-alerte" role="alert"><b>⚠️ La cession n’est pas encore signée.</b> Dites au client : <i>« Vous serez recontacté pour signer la cession de créance. »</i> Vous pouvez quand même proposer les créneaux.</div>
          : <p className="muted">Si elle n’est pas signée, répondez Non : vous proposez quand même les créneaux, et le client sera recontacté pour la signer.</p>}
        {err && <p className="error" role="alert">{err}</p>}
        <div className="cession-choix">
          <button type="button" className="btn primary" disabled={busy} onClick={() => void repondre(true)}>✅ Oui, elle est signée</button>
          <button type="button" className="btn" disabled={busy} onClick={() => void repondre(false)}>{signee === false ? '📅 Continuer (toujours pas signée)' : '❌ Non, pas encore'}</button>
          <button type="button" className="btn ghost" disabled={busy} onClick={() => setOuvert(false)}>Fermer</button>
        </div>
      </div>
    </div>}
  </>
}
