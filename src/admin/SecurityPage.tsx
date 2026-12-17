import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import EncryptionProofCard from './EncryptionProofCard'
import { supabase } from '../supabase'

interface Factor { id: string; status: string; friendly_name?: string | null; created_at: string }

// Activation de la double authentification (TOTP) : Google Authenticator, Microsoft Authenticator, 1Password…
export default function SecurityPage() {
  const [factors, setFactors] = useState<Factor[]>([])
  const [enroll, setEnroll] = useState<{ id: string; qr: string; secret: string } | null>(null)
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const { data } = await supabase.auth.mfa.listFactors()
    setFactors((data?.all ?? []) as Factor[])
  }, [])
  useEffect(() => { load() }, [load])
  const verified = factors.filter((f) => f.status === 'verified')

  async function start() {
    setMsg(''); setBusy(true)
    // nettoie un enrôlement abandonné
    for (const f of factors.filter((x) => x.status !== 'verified')) await supabase.auth.mfa.unenroll({ factorId: f.id })
    const { data, error } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: `Eco Habitat ${new Date().toLocaleDateString('fr-FR')}` })
    setBusy(false)
    if (error || !data) return setMsg("Activation impossible pour le moment (la double authentification doit être autorisée sur le projet).")
    setEnroll({ id: data.id, qr: data.totp.qr_code, secret: data.totp.secret })
  }
  async function verifyEnroll(e: React.FormEvent) {
    e.preventDefault(); if (!enroll) return
    setBusy(true); setMsg('')
    const ch = await supabase.auth.mfa.challenge({ factorId: enroll.id })
    if (ch.error) { setBusy(false); return setMsg('Échec. Réessaie.') }
    const v = await supabase.auth.mfa.verify({ factorId: enroll.id, challengeId: ch.data.id, code: code.trim() })
    setBusy(false)
    if (v.error) return setMsg('Code incorrect.')
    setEnroll(null); setCode(''); setMsg('Double authentification activée ✓ — elle te sera demandée à chaque connexion.'); await load()
  }
  async function remove(f: Factor) {
    if (!confirm('Désactiver la double authentification ? Ton compte sera moins protégé.')) return
    const { error } = await supabase.auth.mfa.unenroll({ factorId: f.id })
    setMsg(error ? 'Désactivation refusée (vérifie ton code de connexion récent).' : 'Désactivée.'); await load()
  }

  return (
    <div className="app">
      <header><Link className="link" to="/reglages">← Réglages</Link><b>Sécurité du compte</b></header>
      <main className="col">
        <div className="card">
          <h3>Double authentification</h3>
          <p className="muted">{verified.length ? '✅ Activée. Un code à 6 chiffres est demandé après ton mot de passe.' : '⚠️ Non activée. Fortement recommandé pour l’administrateur : sans elle, un mot de passe volé suffit pour tout voir.'}</p>
          {!enroll && !verified.length && <button className="btn primary" disabled={busy} onClick={start}>Activer la double authentification</button>}
          {verified.map((f) => <div key={f.id} className="flow-row"><div>{f.friendly_name ?? 'Authentificateur'}<div className="muted small">ajouté le {new Date(f.created_at).toLocaleDateString('fr-FR')}</div></div><button className="btn danger" onClick={() => remove(f)}>Désactiver</button></div>)}
          {enroll && (
            <form onSubmit={verifyEnroll} className="dform">
              <p>1. Scanne ce QR code avec ton application d’authentification.</p>
              <img src={enroll.qr} alt="QR code d’activation" style={{ width: 200, height: 200, background: '#fff', padding: 8, borderRadius: 12 }} />
              <p className="muted small">Ou saisis cette clé : <code>{enroll.secret}</code></p>
              <p>2. Saisis le code à 6 chiffres affiché.</p>
              <input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} required />
              <div className="actions"><button type="button" className="btn" onClick={async () => { await supabase.auth.mfa.unenroll({ factorId: enroll.id }); setEnroll(null); load() }}>Annuler</button>
                <button className="btn primary" disabled={busy || code.length !== 6}>Activer</button></div>
            </form>)}
          {msg && <p className="muted" role="status">{msg}</p>}
        </div>
        <EncryptionProofCard />
        <p className="muted small">Conserve une copie de la clé dans ton gestionnaire de mots de passe : en cas de perte du téléphone, c’est elle qui permet de récupérer l’accès.</p>
      </main>
    </div>
  )
}
