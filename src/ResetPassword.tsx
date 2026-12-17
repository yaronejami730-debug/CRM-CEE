import { useState } from 'react'
import { supabase } from './supabase'
import { MIN_PASSWORD } from './lib/ChangePassword'

// Page /reset-password?token_hash=…&type=recovery (lien envoyé par Brevo). Le jeton n'est consommé qu'au clic sur « Enregistrer » :
// ainsi un antivirus ou un aperçu de lien qui ouvre la page ne l'invalide pas.
export default function ResetPassword() {
  const params = new URLSearchParams(location.search)
  const tokenHash = params.get('token_hash') ?? ''
  const [a, setA] = useState(''), [b, setB] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (a.length < MIN_PASSWORD) return setErr(`Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères.`)
    if (a !== b) return setErr('Les deux mots de passe ne sont pas identiques.')
    setBusy(true)
    const v = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: 'recovery' })
    if (v.error) { setBusy(false); return setErr('Ce lien n’est plus valable. Redemandez une réinitialisation depuis la page de connexion.') }
    const u = await supabase.auth.updateUser({ password: a })
    setBusy(false)
    if (u.error) return setErr(/weak|pwned|compromised/i.test(u.error.message) ? 'Ce mot de passe est trop faible ou connu. Choisis-en un autre.' : /same|different/i.test(u.error.message) ? 'Choisis un mot de passe différent de l’ancien.' : 'Changement impossible. Redemande un lien.')
    setDone(true); setTimeout(() => location.replace('/crm'), 1200)
  }

  return (
    <div className="login">
      <img className="logo-img big" src="/eh2-logo-blanc.png" alt="Eco Habitat" />
      <form className="card login-card" onSubmit={submit}>
        <h1>Nouveau mot de passe</h1>
        {!tokenHash ? <p className="error" role="alert">Lien incomplet. Redemandez une réinitialisation depuis la page de connexion.</p> : done ? <p className="okmsg" role="status">Mot de passe enregistré. Connexion…</p> : (<>
          <p className="muted">Choisis un mot de passe personnel : {MIN_PASSWORD} caractères minimum.</p>
          <label>Nouveau mot de passe<input type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} autoFocus /></label>
          <label>Confirme-le<input type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></label>
          {err && <p className="error" role="alert">{err}</p>}
          <button className="btn primary lg" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></>)}
      </form>
    </div>
  )
}
