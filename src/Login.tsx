import { useEffect, useState } from 'react'
import { CODE_PAUSE_MS, accesParCode, codeComplet, envoiApresPause, longueurCode } from './saisie/acces'
import { versionLisible } from './lib/version'
import { supabase } from './supabase'

export default function Login() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [forgot, setForgot] = useState(false)
  const [sent, setSent] = useState(false)
  const [parCode, setParCode] = useState(false)
  const [code, setCode] = useState('')
  async function entrerCode(c: string) {
    setBusy(true); setError('')
    try { location.assign(await accesParCode(c)) } catch (e) { setError((e as Error).message); setCode(''); setBusy(false) }
  }
  // 11/12/2026 : envoi automatique à la longueur du dernier code accepté, sinon après une pause de frappe (code de 4 à 8 chiffres)
  const [nCode] = useState(longueurCode)
  useEffect(() => {
    if (!parCode || busy || !envoiApresPause(code, nCode)) return
    const t = window.setTimeout(() => void entrerCode(code), CODE_PAUSE_MS)
    return () => window.clearTimeout(t)
  }, [code, parCode, busy, nCode]) // eslint-disable-line react-hooks/exhaustive-deps

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    setBusy(true); setError('')
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error) setError('Email ou mot de passe incorrect.')
    setBusy(false)
  }

  // Mot de passe oublié : le lien est envoyé par e-mail (Brevo). Même message que le compte existe ou non.
  async function reset(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('')
    const { error } = await supabase.functions.invoke('send-password-reset', { body: { email } })
    setBusy(false)
    if (error) return setError('Envoi impossible. Réessaie dans un instant.')
    setSent(true)
  }

  return (
    <div className="login-wrap">
      <section className="login-hero" aria-hidden="false">
        <img className="logo-img" src="/logo-white.png" alt="Éco CEE" />
        <div>
          <h2>Chaque pare-brise, prouvé photo par photo.</h2>
          <p>Dossiers, photos horodatées, signatures et calibrage réunis, du rendez-vous jusqu’au dossier assureur.</p>
        </div>
        {/* balayage d'essuie-glace : le seul mouvement de l'interface, joué une fois à l'ouverture */}
        <svg className="wiper" viewBox="0 0 520 520" aria-hidden="true">
          <path d="M 49 417 A 400 400 0 0 1 482 102" fill="none" stroke="#fff" strokeOpacity=".18" strokeWidth="1.5" strokeDasharray="3 7" />
          <g className="arm">
            <line x1="440" y1="500" x2="440" y2="250" stroke="#fff" strokeOpacity=".55" strokeWidth="3" strokeLinecap="round" />
            <rect x="436" y="96" width="8" height="170" rx="4" fill="#CF3A12" />
            <circle cx="440" cy="500" r="9" fill="#fff" fillOpacity=".85" />
          </g>
        </svg>
      </section>
      <section className="login-panel">
        {parCode ? (
        <form onSubmit={(e) => { e.preventDefault(); if (code.length >= 4) void entrerCode(code) }} className="login-card">
          <h1>Code d’accès</h1>
          <p className="sub">Entrez le code pour accéder aux dossiers.</p>
          {/* 16/12/2026 : champ texte masqué en CSS, plus type="password" (le Trousseau de l'iPhone y remettait l'ancien code) */}
          <input className="code-acces code-masque" value={code} type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" autoCorrect="off" spellCheck={false} name="code-saisie" maxLength={8} autoFocus disabled={busy} aria-label="Code d’accès"
            onChange={(e) => { const c = e.target.value.replace(/\D/g, ''); setCode(c); if (codeComplet(c, nCode)) void entrerCode(c) }} />
          {error && <p className="error" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          <button className="btn primary lg" disabled={busy || code.length < 4}>{busy ? 'Vérification…' : 'Entrer'}</button>
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { setParCode(false); setError(''); setCode('') }}>Retour à la connexion</button>
          {versionLisible() && <p className="version-app">Version du {versionLisible()}</p>}
        </form>) : forgot ? (
        <form onSubmit={reset} className="login-card">
          <h1>Mot de passe oublié</h1>
          <p className="sub">Saisis ton e-mail : si un compte existe, tu reçois un lien pour choisir un nouveau mot de passe.</p>
          <label>Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {error && <p className="error" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          {sent && <p className="okmsg" role="status" style={{ marginTop: 12 }}>Si un compte existe pour cette adresse, un e-mail vient d’être envoyé. Pense à vérifier les indésirables.</p>}
          <button className="btn primary lg" disabled={busy || sent}>{busy ? 'Envoi…' : 'Envoyer le lien'}</button>
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { setForgot(false); setSent(false); setError('') }}>Retour à la connexion</button>
        </form>) : (
        <form onSubmit={submit} className="login-card">
          <h1>Connexion</h1>
          <p className="sub">Accède à tes dossiers.</p>
          <label>Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          <label>Mot de passe
            <input type="password" required autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
          {error && <p className="error" role="alert" style={{ marginTop: 12 }}>{error}</p>}
          <button className="btn primary lg" disabled={busy}>{busy ? 'Connexion…' : 'Se connecter'}</button>
          <button type="button" className="btn" style={{ marginTop: 8 }} onClick={() => { setForgot(true); setError('') }}>Mot de passe oublié ?</button>
          <div className="login-ou"><span>ou</span></div>
          {/* 16/12/2026 (propriétaire : « le code doit différencier les liens depuis /crm, là ça ne marche pas ») : le code est TOUJOURS demandé.
              Avant, un appareil qui avait déjà ouvert un lien y repartait directement (lienPret), sans jamais afficher le champ du code :
              impossible d'ouvrir un autre lien avec son code (2652 pour le lien nominatif, 2600 pour le principal). */}
          <button type="button" className="btn lg login-code" onClick={() => { setParCode(true); setError('') }}>🔢 Se connecter avec le code d’accès</button>
        </form>)}
      </section>
    </div>
  )
}
