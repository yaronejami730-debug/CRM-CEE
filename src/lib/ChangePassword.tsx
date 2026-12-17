import { useState } from 'react'
import { supabase } from '../supabase'

export const MIN_PASSWORD = 12

// Écran imposé à la première connexion d'un compte créé par l'administrateur (mot de passe temporaire)
export default function ChangePassword({ onDone }: { onDone: () => void }) {
  const [a, setA] = useState(''), [b, setB] = useState('')
  const [err, setErr] = useState(''), [busy, setBusy] = useState(false)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setErr('')
    if (a.length < MIN_PASSWORD) return setErr(`Le mot de passe doit faire au moins ${MIN_PASSWORD} caractères.`)
    if (a !== b) return setErr('Les deux mots de passe ne sont pas identiques.')
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: a, data: { must_change: false } })
    if (error) { setBusy(false); return setErr(/same|different/i.test(error.message) ? 'Choisis un mot de passe différent du mot de passe temporaire.' : /weak|pwned|compromised/i.test(error.message) ? 'Ce mot de passe est trop faible ou connu. Choisis-en un autre.' : 'Changement impossible. Réessaie.') }
    await supabase.auth.refreshSession()
    setBusy(false); onDone()
  }

  return (
    <div className="login">
      <img className="logo-img big" src="/logo-couleur.png" alt="Eco Habitat" />
      <form className="card login-card" onSubmit={submit}>
        <h1>Choisis ton mot de passe</h1>
        <p className="muted">Tu t’es connecté avec un mot de passe temporaire. Choisis-en un personnel : {MIN_PASSWORD} caractères minimum.</p>
        <label>Nouveau mot de passe<input type="password" autoComplete="new-password" value={a} onChange={(e) => setA(e.target.value)} autoFocus /></label>
        <label>Confirme-le<input type="password" autoComplete="new-password" value={b} onChange={(e) => setB(e.target.value)} /></label>
        {err && <p className="error" role="alert">{err}</p>}
        <div className="actions"><button className="btn primary" disabled={busy}>{busy ? 'Enregistrement…' : 'Enregistrer'}</button></div>
        <button type="button" className="btn ghost" onClick={() => supabase.auth.signOut()}>Se déconnecter</button>
      </form>
    </div>
  )
}
