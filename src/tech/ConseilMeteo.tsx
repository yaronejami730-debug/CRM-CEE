import { useCallback, useEffect, useState } from 'react'
import { dureeTexte, type Colle, type Conseil, type MeteoPose } from '../../supabase/functions/_shared/conseil-colle'

// Conseil météo du jour (09/12/2026, SQL 146) : en haut de la fiche d'intervention. Un collègue qui conseille, jamais un ordre ni un blocage.
// Recalculé à chaque ouverture : une date, une heure ou une adresse changée donne un nouveau conseil.

interface Reponse {
  ok: boolean; meteo: MeteoPose | null; conseil?: Conseil; colles?: Colle[]
  choix?: { colle_id: string | null; colle_nom: string | null; pourquoi: string | null; fin_pose_at: string | null; liberation_at: string | null }
  message?: string | null
}
const AUTRE = '__autre'
const hParis = (iso: string) => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit' }).format(new Date(iso)).replace(':', ' h ')
const maintenantHHMM = () => new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date())
const nomC = (c: Colle) => (c.marque ? `${c.nom} (${c.marque})` : c.nom)

export default function ConseilMeteo({ id, telephone, appel, terminee }: {
  id: string; telephone: string | null; terminee: boolean
  appel: <T>(body: Record<string, unknown>) => Promise<T>
}) {
  const [r, setR] = useState<Reponse | null>(null), [err, setErr] = useState(false)
  const [colle, setColle] = useState(''), [autre, setAutre] = useState(''), [pourquoi, setPourquoi] = useState(''), [fin, setFin] = useState(maintenantHHMM)
  const [busy, setBusy] = useState(false), [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null), [ouvert, setOuvert] = useState(true)
  const charger = useCallback(async () => {
    try {
      const x = await appel<Reponse>({ action: 'conseil', id }); setR(x); setErr(false)
      setColle((v) => v || x.choix?.colle_id || (x.choix?.colle_nom ? AUTRE : x.conseil?.conseillee?.id ?? (x.colles?.length ? '' : AUTRE)))
      if (x.choix?.colle_nom && !x.choix.colle_id) setAutre((v) => v || x.choix!.colle_nom!)
      if (x.choix?.pourquoi) setPourquoi((v) => v || x.choix!.pourquoi!)
    } catch { setErr(true) }
  }, [appel, id])
  useEffect(() => { void charger() }, [charger])

  if (err && !r) return <section className="tf-bloc cm"><h2>🌤️ Préconisation du jour</h2><p className="muted">Météo indisponible pour le moment. Vous pouvez continuer normalement.</p></section>
  if (!r) return <section className="tf-bloc cm"><h2>🌤️ Préconisation du jour</h2><p className="muted">Je regarde la météo…</p></section>
  const m = r.meteo, c = r.conseil, colles = r.colles ?? []
  const conseilleeId = c?.conseillee?.id ?? null
  const autreChoisie = colle !== '' && colle !== AUTRE && conseilleeId && colle !== conseilleeId
  const tel = (telephone ?? '').replace(/[^\d+]/g, ''), wa = tel.replace(/^\+/, '').replace(/^0/, '33')
  const message = r.message ?? null

  async function enregistrer() {
    setBusy(true); setMsg(null)
    try {
      const x = await appel<{ liberation_at: string; minutes: number; message: string }>({ action: 'colle', id, colle: colle && colle !== AUTRE ? colle : null, autre: colle === AUTRE ? autre : null, pourquoi, fin })
      setMsg({ ok: true, t: `Le client peut reprendre la route à ${hParis(x.liberation_at)} (${dureeTexte(x.minutes)} après la fin de pose).` })
      setR((v) => v ? { ...v, message: x.message, choix: { colle_id: colle && colle !== AUTRE ? colle : null, colle_nom: null, pourquoi, fin_pose_at: null, liberation_at: x.liberation_at } } : v)
    } catch (e) { setMsg({ ok: false, t: (e as Error).message }) }
    setBusy(false)
  }

  return (
    <section className="tf-bloc cm" aria-label="Préconisation du jour">
      <h2>🌤️ Préconisation du jour</h2>
      {m ? <div className="cm-meteo">
        <span><b>{m.temp != null ? `${Math.round(m.temp)} °C` : '—'}</b><small>{m.tempMax != null && m.temp != null && Math.round(m.tempMax) !== Math.round(m.temp) ? `jusqu’à ${Math.round(m.tempMax)} °C` : 'température'}</small></span>
        <span><b>{m.humidite != null ? `${m.humidite} %` : '—'}</b><small>humidité</small></span>
        <span className={c?.pluie ? 'pluie' : ''}><b>{m.probaPluie != null ? `${m.probaPluie} %` : '—'}</b><small>{c?.pluie ? 'pluie prévue' : 'risque de pluie'}</small></span>
        {m.vent != null && <span><b>{m.vent}</b><small>km/h de vent</small></span>}
      </div> : <p className="muted small cm-indispo">Météo indisponible pour ce créneau (date lointaine ou adresse inconnue). Fiez-vous au temps sur place.</p>}

      {c && <>
        <p className="cm-phrase">{c.phrase}</p>
        <p className="cm-explication">{c.explication}</p>
        {c.immobilisationMin != null && <p className="cm-immo">⏱️ Immobilisation à annoncer au client : <b>au moins {dureeTexte(c.immobilisationMin)}</b> après la fin de pose</p>}
        {c.horsPlage.length > 0 && <p className="cm-hors">À éviter aujourd’hui : {c.horsPlage.map((x) => `${x.nom} (${x.raison})`).join(' · ')}</p>}
        <button type="button" className="cm-plus" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>{ouvert ? '▾' : '▸'} Les précautions du jour ({c.precautions.length})</button>
        {ouvert && <ul className="cm-precautions">{c.precautions.map((p) => <li key={p}>{p}</li>)}</ul>}
        <p className="cm-libre">C’est une préconisation : vous connaissez le terrain, c’est vous qui avez le dernier mot.</p>
      </>}

      {!terminee || r.choix?.liberation_at ? <div className="cm-choix">
        <h3>La colle que vous utilisez</h3>
        <select value={colle} onChange={(e) => setColle(e.target.value)} aria-label="Colle utilisée">
          <option value="" disabled>Choisir…</option>
          {colles.map((x) => <option key={x.id} value={x.id}>{nomC(x)}{x.id === conseilleeId ? ' ★ préconisée' : ''}</option>)}
          <option value={AUTRE}>Autre colle…</option>
        </select>
        {colle === AUTRE && <input type="text" value={autre} maxLength={120} placeholder="Nom de la colle" onChange={(e) => setAutre(e.target.value)} aria-label="Nom de la colle" />}
        {autreChoisie && <input type="text" value={pourquoi} maxLength={300} placeholder="Pourquoi ? (facultatif)" onChange={(e) => setPourquoi(e.target.value)} aria-label="Pourquoi cette colle (facultatif)" />}
        <label className="cm-fin">Fin de pose<input type="time" value={fin} step={300} onChange={(e) => setFin(e.target.value)} /></label>
        <button type="button" className="btn primary" disabled={busy || !colle || (colle === AUTRE && !autre.trim()) || !fin} onClick={() => void enregistrer()}>{busy ? 'Enregistrement…' : 'Valider la fin de pose'}</button>
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.t}</p>}
        {!msg && r.choix?.liberation_at && <p className="okmsg" role="status">Client libéré à partir de {hParis(r.choix.liberation_at)}.</p>}
        {message && <div className="cm-client">
          <h3>Consignes au client</h3>
          <p className="cm-msg">{message}</p>
          <div className="cm-envoi">
            {tel && <a className="btn" href={`sms:${tel}?&body=${encodeURIComponent(message)}`}>💬 SMS</a>}
            {wa && <a className="btn" href={`https://wa.me/${wa}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer">🟢 WhatsApp</a>}
          </div>
        </div>}
      </div> : null}
    </section>
  )
}
