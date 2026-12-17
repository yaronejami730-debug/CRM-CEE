import { useEffect, useRef, useState } from 'react'
import { clearSession, getSession, loadSuivi, PortalError, saveSession, suiviInfo, suiviSend, suiviVerify, type OtpChannel, type Suivi } from './api'
import { StepArt } from './SuiviArt'
import { frise } from './suiviSteps'

// Page publique de suivi (/suivi/:token) : 4 étapes, rien d'autre. Ni documents, ni montants, ni accord de l'assureur.

export default function SuiviPage() {
  const token = location.pathname.split('/')[2] ?? ''
  const [s, setS] = useState<Suivi | null>(null)
  const [err, setErr] = useState('')
  // Vérification par code : null = pas demandée ; sinon le client choisit SMS ou e-mail puis saisit le code reçu
  const [gate, setGate] = useState<{ channels: OtpChannel[]; step: 'choose' | 'code'; sent?: OtpChannel } | null>(null)
  const gateRef = useRef(gate); gateRef.current = gate   // 11/12/2026 : l'intervalle lit la valeur à jour (l'écran du code était écrasé toutes les 60 s)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)
  const [cool, setCool] = useState(0)
  useEffect(() => {
    const add = (name: string, content: string) => { const m = document.createElement('meta'); m.name = name; m.content = content; document.head.appendChild(m); return m }
    const a = add('robots', 'noindex, nofollow'), b = add('referrer', 'no-referrer'); document.title = 'Suivi de mon sinistre · Eco Habitat'
    return () => { a.remove(); b.remove() }
  }, [])
  useEffect(() => {
    if (cool <= 0) return
    const t = setTimeout(() => setCool((c) => c - 1), 1000)
    return () => clearTimeout(t)
  }, [cool])
  const askCode = () => suiviInfo(token).then((i) => { if (i.verified) return load(); setGate({ channels: i.channels, step: 'choose' }) }).catch((e: PortalError) => setErr(e.message))
  const load = () => loadSuivi(token, getSession(token)).then((v) => { setS(v); setGate(null) }).catch((e: PortalError) => {
    if (e.otp) { clearSession(token); setS(null); void askCode() } else setErr(e.status === 404 ? 'Ce lien de suivi n’est plus valable.' : e.message)
  })
  useEffect(() => {
    void load()
    const t = setInterval(() => { if (document.visibilityState === 'visible' && !gateRef.current) loadSuivi(token, getSession(token)).then(setS).catch((e: PortalError) => { if (e.otp) { clearSession(token); setS(null); void askCode() } }) }, 60_000)
    return () => clearInterval(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token])

  async function send(c: OtpChannel) {
    setBusy(true); setMsg('')
    try { await suiviSend(token, c.channel); setGate((g) => g && { ...g, step: 'code', sent: c }); setCode(''); setCool(60) }
    catch (e) { setMsg((e as PortalError).message) }
    setBusy(false)
  }
  async function verify(value: string) {
    setBusy(true); setMsg('')
    try { const r = await suiviVerify(token, value); saveSession(token, r.session, r.expires_at); await load() }
    catch (e) { const pe = e as PortalError; setMsg(pe.message); setCode(''); if (pe.locked) setGate((g) => g && { ...g, step: 'choose' }) }
    setBusy(false)
  }

  return (
    <div className="portal">
      <img src="/logo-couleur.png" alt="Eco Habitat" className="logo" />
      {err && <div className="card"><h1>Suivi indisponible</h1><p className="muted">{err}</p></div>}
      {!s && !err && !gate && <p className="muted" style={{ textAlign: 'center' }}>Chargement…</p>}
      {!s && !err && gate && (
        <div className="card">
          <h1>Vérifions que c’est bien vous</h1>
          {gate.step === 'choose' ? (
            <>
              <p className="muted">Pour protéger votre dossier, nous vous envoyons un code à 6 chiffres. Comment souhaitez-vous le recevoir ?</p>
              {gate.channels.map((c) => (
                <button key={c.channel} type="button" className="btn primary" style={{ marginBottom: 10 }} disabled={busy} onClick={() => void send(c)}>
                  {c.channel === 'sms' ? `Recevoir un SMS au ${c.to}` : `Recevoir un e-mail à ${c.to}`}
                </button>))}
              {gate.channels.length === 0 && <p className="muted">Aucun numéro ni e-mail n’est enregistré pour ce dossier. Appelez-nous, nous vous aiderons.</p>}
            </>
          ) : (
            <>
              <p className="muted">Nous venons d’envoyer un code à 6 chiffres {gate.sent?.channel === 'sms' ? 'par SMS au' : 'par e-mail à'} <b>{gate.sent?.to}</b>. Il est valable 10 minutes.</p>
              <input className="otp" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*" maxLength={6} placeholder="Code à 6 chiffres" aria-label="Code à 6 chiffres" value={code} autoFocus
                style={{ fontSize: 28, letterSpacing: 8, textAlign: 'center', width: '100%', padding: 12, marginBottom: 10 }}
                onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6) void verify(v) }} />
              <button type="button" className="btn primary" disabled={busy || code.length !== 6} onClick={() => void verify(code)}>{busy ? 'Vérification…' : 'Valider'}</button>
              <p className="muted small" style={{ textAlign: 'center', marginTop: 12 }}>
                {cool > 0 ? `Vous pourrez demander un nouveau code dans ${cool} s.` : <button type="button" className="link" onClick={() => gate.sent && void send(gate.sent)}>Renvoyer le code</button>}
                {' · '}<button type="button" className="link" onClick={() => { setGate((g) => g && { ...g, step: 'choose' }); setMsg('') }}>Changer de moyen</button>
              </p>
            </>)}
          {msg && <p className="error" role="alert">{msg}</p>}
        </div>)}
      {s && (() => { const steps = frise(s); return (
        <>
          <header className="suivi-head">
            <span className="suivi-kicker">Suivi de votre dossier</span>
            <h1>{s.prenom ? `Bonjour ${s.prenom}` : 'Bonjour'}</h1>
            <span className="suivi-ref">Dossier {s.numero}{s.annule ? ' · annulé' : ''}</span>
            <div className="suivi-prog" role="img" aria-label={`${steps.filter((e) => e.state === 'fait').length} étapes sur ${steps.length} terminées`}>
              <i style={{ width: `${(steps.filter((e) => e.state === 'fait').length / steps.length) * 100}%` }} />
            </div>
            <span className="suivi-count">{steps.filter((e) => e.state === 'fait').length} étape{steps.filter((e) => e.state === 'fait').length > 1 ? 's' : ''} sur {steps.length}</span>
          </header>
          <div className="card">
            <ol className="frise">
              {steps.map((e) => (
                <li key={e.key} className={`frise-step ${e.state}${e.skip ? ' skip' : ''}`}>
                  <span className="frise-dot" aria-hidden>{e.state === 'fait' ? '✓' : ''}</span>
                  <span className="frise-art"><StepArt kind={e.art} state={e.state} /></span>
                  <div className="frise-txt"><b>{e.title}</b><div className="muted small">{e.detail}</div></div>
                </li>
              ))}
            </ol>
          </div>
          <p className="muted small" style={{ textAlign: 'center' }}>Cette page se met à jour automatiquement. Une question ? Répondez à l’e-mail reçu ou appelez-nous.</p>
        </>) })()}
    </div>
  )
}
