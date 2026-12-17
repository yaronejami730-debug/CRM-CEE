import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { BASES, DEFAULT_ROLES, PERMS, slugRole, type RoleDef } from '../lib/permissions'

const clean = (m: string) => m.replace(/^.*: /, '')

export default function RolesAdmin() {
  const { roles, reloadRoles } = useAuth()
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [msg, setMsg] = useState('')
  const [form, setForm] = useState<{ label: string; base: RoleDef['base'] } | null>(null)

  const loadCounts = useCallback(async () => {
    const { data } = await supabase.from('profiles').select('role_key,role')
    const c: Record<string, number> = {}
    for (const p of (data as { role_key: string | null; role: string }[]) ?? []) { const k = p.role_key ?? p.role; c[k] = (c[k] ?? 0) + 1 }
    setCounts(c)
  }, [])
  useEffect(() => { void loadCounts() }, [loadCounts])

  async function save(r: RoleDef, v: Partial<Pick<RoleDef, 'label' | 'permissions'>>) {
    const { error } = await supabase.from('roles').update(v).eq('key', r.key)
    setMsg(error ? clean(error.message) : 'Enregistré.')
    await reloadRoles()
  }
  const toggle = (r: RoleDef, perm: string) =>
    save(r, { permissions: r.permissions.includes(perm) ? r.permissions.filter((x) => x !== perm) : [...r.permissions, perm] })

  async function create(e: React.FormEvent) {
    e.preventDefault(); if (!form) return
    const base = DEFAULT_ROLES.find((d) => d.key === form.base)!
    const { error } = await supabase.from('roles').insert({ key: slugRole(form.label, roles.map((r) => r.key)), label: form.label.trim(), base: form.base, permissions: base.permissions })
    setMsg(error ? clean(error.message) : 'Rôle créé. Règle maintenant ses droits ci-dessous.')
    if (!error) setForm(null)
    await reloadRoles()
  }
  async function remove(r: RoleDef) {
    if (!window.confirm(`Supprimer le rôle « ${r.label} » ?`)) return
    const { error } = await supabase.from('roles').delete().eq('key', r.key)
    setMsg(error ? 'Suppression impossible : des comptes ont encore ce rôle.' : 'Rôle supprimé.')
    await reloadRoles()
  }

  return (
    <div className="app">
      <header><Link className="link" to="/reglages">← Réglages</Link><b>Rôles et droits</b></header>
      <main className="col">
        <p className="muted small">Les cases décident des <b>écrans</b> que chaque rôle voit. Le <b>niveau d’accès</b> (non modifiable après création) décide des <b>données</b> réellement lisibles : un écran ouvert à un rôle ne montre que ce que son niveau permet.</p>
        {!form ? <button className="btn primary" onClick={() => { setMsg(''); setForm({ label: '', base: 'technicien' }) }}>+ Nouveau rôle</button> : (
          <form className="card dform" onSubmit={create}>
            <b>Nouveau rôle</b>
            <label>Nom du rôle<input required minLength={2} maxLength={40} autoComplete="off" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} placeholder="ex. Gestionnaire" /></label>
            <label>Niveau d’accès aux données<select value={form.base} onChange={(e) => setForm({ ...form, base: e.target.value as RoleDef['base'] })}>
              {BASES.map((b) => <option key={b.key} value={b.key}>{b.label} — {b.desc}</option>)}</select></label>
            <p className="hint">Les droits de départ sont ceux du niveau choisi. Tu les ajustes juste après.</p>
            <div className="actions"><button type="button" className="btn" onClick={() => setForm(null)}>Annuler</button><button className="btn primary">Créer le rôle</button></div>
          </form>)}
        {msg && <p className="muted" role="alert">{msg}</p>}
        {roles.map((r) => {
          const locked = r.key === 'admin'
          const def = DEFAULT_ROLES.find((d) => d.key === r.key)
          const changed = def && [...def.permissions].sort().join() !== [...r.permissions].sort().join()
          return (
            <div key={r.key} className="card dform">
              <div className="row2">
                <label>Rôle{r.system ? '' : ' (renommable)'}<input defaultValue={r.label} disabled={r.system} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== r.label && save(r, { label: e.target.value.trim() })} /></label>
                <div><span className="muted small">Niveau d’accès</span><br /><span className="chip">{BASES.find((b) => b.key === r.base)?.label}</span> <span className="muted small">{counts[r.key] ?? 0} compte(s)</span></div>
              </div>
              {locked && <p className="hint">Le Super administrateur a toujours tous les droits : on ne peut pas le réduire (pour ne jamais se retrouver bloqué).</p>}
              {PERMS.map((p) => (
                <label key={p.key} className="chk"><input type="checkbox" checked={r.permissions.includes(p.key)} disabled={locked} onChange={() => void toggle(r, p.key)} /> <b>{p.label}</b> <span className="muted small">— {p.desc}</span></label>))}
              <div className="actions">
                {changed && !locked && <button className="btn" onClick={() => void save(r, { permissions: def!.permissions })}>Revenir aux droits par défaut</button>}
                {!r.system && <button className="btn" disabled={(counts[r.key] ?? 0) > 0} title={(counts[r.key] ?? 0) > 0 ? 'Des comptes ont ce rôle' : ''} onClick={() => void remove(r)}>Supprimer</button>}
              </div>
            </div>)
        })}
      </main>
    </div>
  )
}
