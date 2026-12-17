import { useEffect, useState } from 'react'
import { supabase } from '../supabase'

// Deuxième facteur (code à 6 chiffres) demandé après le mot de passe quand le compte a activé la double authentification.
export default function MfaChallenge({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [factor, setFactor] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    supabase.auth.mfa.listFactors().then(({ data }) => {
      const f = data?.totp?.find((x) => x.status === 'verified')
      if (f) setFactor(f.id); else setErr('Aucun facteur de double authentification trouvé.')
    }).catch(() => setErr('Lecture impossible. Vérifie ta connexion puis recharge.'))
  }, [])

  async function verify(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('')
    const ch = await supabase.auth.mfa.challenge({ factorId: factor })
    if (ch.error) { setBusy(false); return setErr('Impossible de lancer la vérification. Réessaie.') }
    const v = await supabase.auth.mfa.verify({ factorId: factor, challengeId: ch.data.id, code: code.trim() })
    setBusy(false)
    if (v.error) { setCode(''); return setErr('Code incorrect ou expiré.') }
    onDone()
  }

  return (
    <div className="login">
      <img className="logo-img big" src="/logo-couleur.png" alt="Eco Habitat" />
      <form onSubmit={verify} className="card login-card">
        <h1>Vérification en deux étapes</h1>
        <p className="muted">Saisis le code à 6 chiffres affiché par ton application d’authentification.</p>
        <label>Code
          <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
        </label>
        {err && <p className="error" role="alert">{err}</p>}
        <button className="btn primary" disabled={busy || code.length !== 6 || !factor}>{busy ? 'Vérification…' : 'Valider'}</button>
        <button type="button" className="link" style={{ color: 'var(--mut)', marginTop: 12 }} onClick={() => supabase.auth.signOut()}>Annuler et se déconnecter</button>
      </form>
    </div>
  )
}
