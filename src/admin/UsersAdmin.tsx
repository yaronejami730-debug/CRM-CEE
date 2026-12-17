import { Link } from 'react-router-dom'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { Plus, Search } from '../ui/icons'
import { BASES, PERMS, type RoleDef } from '../lib/permissions'
import './users.css'

interface P { id: string; role: 'admin' | 'technicien' | 'calibreur' | 'telepro' | 'operateur'; role_key: string | null; nom: string | null; contact_id: string | null; active: boolean }
interface C { id: string; nom: string; prenom: string; type: string }
type Filter = 'tous' | 'actifs' | 'attente'
const COLORS = ['#17428F', '#0A7886', '#5B36B0', '#157A53', '#935400', '#B0213A']
const colorOf = (id: string) => COLORS[[...id].reduce((a, c) => a + c.charCodeAt(0), 0) % COLORS.length]
const initials = (nom: string | null, email: string) => {
  const w = (nom || email.split('@')[0] || '?').split(/[\s._-]+/).filter(Boolean)
  return ((w[0]?.[0] ?? '?') + (w[1]?.[0] ?? '')).toUpperCase()
}
async function apiError(error: unknown, fallback: string) {
  try { const r = (error as { context?: Response } | null)?.context; if (r) return ((await r.json()) as { error?: string }).error ?? fallback } catch { /* message par défaut */ }
  return fallback
}

export default function UsersAdmin() {
  const { session, roles } = useAuth()
  const [rows, setRows] = useState<P[]>([])
  const [contacts, setContacts] = useState<C[]>([])
  const [emails, setEmails] = useState<Record<string, string>>({})
  const [loaded, setLoaded] = useState(false)
  const [q, setQ] = useState(''); const [filter, setFilter] = useState<Filter>('tous')
  const [openId, setOpenId] = useState<string | null>(null)
  const [inviting, setInviting] = useState(false)
  const [flash, setFlash] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    const [p, c, l] = await Promise.all([supabase.from('profiles').select('*').order('nom'), supabase.from('contacts').select('id,nom,prenom,type').in('type', ['Technicien', 'Partenaire technicien', 'Calibreur']),
      supabase.functions.invoke('admin-users', { body: { action: 'list' } })])
    setRows((p.data as P[]) ?? []); setContacts((c.data as C[]) ?? [])
    const users = (l.data as { users?: { id: string; email: string }[] } | null)?.users
    if (users) setEmails(Object.fromEntries(users.map((u) => [u.id, u.email])))
    setLoaded(true)
  }, [])
  useEffect(() => { void load() }, [load])

  const roleLabel = (p: P) => roles.find((r) => r.key === (p.role_key ?? p.role))?.label ?? p.role
  const waiting = rows.filter((p) => !p.active).length
  const shown = useMemo(() => {
    const k = q.trim().toLowerCase()
    return [...rows].filter((p) => (filter === 'tous' || (filter === 'actifs' ? p.active : !p.active)) && (!k || `${p.nom ?? ''} ${emails[p.id] ?? ''} ${roleLabel(p)}`.toLowerCase().includes(k)))
      .sort((a, b) => Number(a.active) - Number(b.active) || (a.nom ?? '').localeCompare(b.nom ?? ''))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, filter, emails, roles])
  const open = rows.find((p) => p.id === openId) ?? null

  return (
    <div className="page">
      <header className="page-head">
        <div className="page-head-main"><Link className="back" to="/reglages">← Réglages</Link><h1>Utilisateurs</h1><p className="sub">Les personnes qui se connectent à l’application, leur rôle et leur accès</p></div>
        <div className="head-actions"><button className="btn primary" onClick={() => { setFlash(null); setInviting(true) }}><Plus size={18} />Inviter un utilisateur</button></div>
      </header>

      <div className="ux-stats">
        <div className="ux-stat"><b>{loaded ? rows.length : '…'}</b><span>Comptes</span></div>
        <div className="ux-stat"><b>{loaded ? rows.length - waiting : '…'}</b><span>Actifs</span></div>
        <div className="ux-stat"><b>{loaded ? waiting : '…'}</b><span>En attente</span></div>
      </div>
      {waiting > 0 && <p className="alert-o">⏳ {waiting} compte{waiting > 1 ? 's' : ''} en attente d’activation (créé{waiting > 1 ? 's' : ''} par inscription ou invitation). Active seulement les personnes que tu connais.</p>}
      {flash && <p className={flash.ok ? 'okmsg' : 'error'} role="status">{flash.text}</p>}

      <div className="ux-bar">
        <div className="searchbox"><Search size={18} /><input className="search" type="search" placeholder="Rechercher un nom, un e-mail, un rôle…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Rechercher" /></div>
        <div className="ux-seg" role="group" aria-label="Filtrer">
          {([['tous', 'Tous'], ['actifs', 'Actifs'], ['attente', 'En attente']] as const).map(([k, l]) => <button key={k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{l}</button>)}
        </div>
      </div>

      <div className="ux-list">
        {!loaded ? <div className="ux-empty">Chargement…</div> : shown.length === 0 ? <div className="ux-empty">Aucun utilisateur ne correspond.</div> :
          shown.map((p) => (
            <button key={p.id} className="ux-row" onClick={() => { setFlash(null); setOpenId(p.id) }}>
              <span className="ux-av" style={{ background: colorOf(p.id) }}>{initials(p.nom, emails[p.id] ?? '')}</span>
              <span className="ux-who"><b>{p.nom || emails[p.id] || '—'}</b><span>{emails[p.id] || '—'}</span></span>
              <span className="chip ux-role">{roleLabel(p)}</span>
              <span className={`ux-dot ${p.active ? 'on' : 'wait'}`}>{p.active ? 'Actif' : 'En attente'}</span>
            </button>))}
      </div>

      {inviting && <InviteModal roles={roles} onClose={() => setInviting(false)} onDone={async (text) => { setInviting(false); setFlash({ ok: true, text }); await load() }} />}
      {open && <UserPane key={open.id} p={open} email={emails[open.id] ?? ''} roles={roles} contacts={contacts} self={open.id === session.user.id}
        onClose={() => setOpenId(null)} reload={load} />}
    </div>
  )
}

function RoleOptions({ roles, value, onChange }: { roles: RoleDef[]; value: string; onChange: (k: string) => void }) {
  return (
    <div className="ux-roles" role="radiogroup" aria-label="Rôle">
      {roles.map((r) => {
        const perms = PERMS.filter((p) => r.permissions.includes(p.key)).map((p) => p.label)
        return (
          <label key={r.key} className={`ux-roleopt ${value === r.key ? 'on' : ''}`}>
            <input type="radio" name="role" checked={value === r.key} onChange={() => onChange(r.key)} />
            <div><b>{r.label}</b><span>{BASES.find((b) => b.key === r.base)?.desc}{perms.length ? ` · Écrans : ${perms.join(', ')}` : ''}</span></div>
          </label>)
      })}
    </div>)
}

function InviteModal({ roles, onClose, onDone }: { roles: RoleDef[]; onClose: () => void; onDone: (text: string) => void }) {
  const [email, setEmail] = useState(''); const [nom, setNom] = useState(''); const [role, setRole] = useState('admin')
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('')
  const [created, setCreated] = useState<{ email: string; password: string } | null>(null)

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr('')
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { email: email.trim(), nom: nom.trim(), role } })
    setBusy(false)
    if (error) return setErr(await apiError(error, 'Création impossible. Réessaie.'))
    if (!data) return setErr('Création impossible. Réessaie.')
    if (data.emailed) onDone(`Compte créé. Un e-mail avec l’accès provisoire est parti à ${data.email}.`)
    else setCreated({ email: data.email, password: data.password })
  }
  return (
    <div className="ux-modal-bg" onClick={onClose}>
      <div className="ux-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
        <button className="close" onClick={() => (created ? onDone('Compte créé.') : onClose())} aria-label="Fermer">✕</button>
        {created ? (<>
          <h2>Compte créé</h2>
          <p className="alert-o">L’e-mail n’a pas pu partir. Transmets ces accès : le mot de passe ne sera plus affiché. La personne le changera à sa première connexion.</p>
          <div className="ux-creds">
            <label>Identifiant<input readOnly value={created.email} className="mono" onFocus={(e) => e.target.select()} /></label>
            <label>Mot de passe provisoire<input readOnly value={created.password} className="mono" onFocus={(e) => e.target.select()} /></label>
          </div>
          <div className="actions"><button className="btn" onClick={() => void navigator.clipboard?.writeText(`Identifiant : ${created.email}\nMot de passe : ${created.password}`)}>Copier les deux</button>
            <button className="btn primary" onClick={() => onDone('Compte créé.')}>Terminé</button></div>
        </>) : (
          <form onSubmit={submit}>
            <h2>Inviter un utilisateur</h2>
            <p className="lead">Un mot de passe provisoire est envoyé par e-mail ; la personne choisit le sien à sa première connexion.</p>
            <label>Nom complet<input autoComplete="off" value={nom} onChange={(e) => setNom(e.target.value)} placeholder="ex. Noam Benchimol" /></label>
            <label>Adresse e-mail<input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="prenom@exemple.fr" /></label>
            <label>Rôle</label>
            <RoleOptions roles={roles.filter((r) => r.key !== 'technicien' && r.key !== 'calibreur')} value={role} onChange={setRole} />
            <p className="muted small">Techniciens et calibreurs n’ont plus de compte : ajoutez-les dans Équipe, ils reçoivent un lien et un code par SMS.</p>
            {err && <p className="error" role="alert">{err}</p>}
            <div className="actions"><button type="button" className="btn" onClick={onClose}>Annuler</button><button className="btn primary" disabled={busy}>{busy ? 'Création…' : 'Créer et envoyer l’accès'}</button></div>
          </form>)}
      </div>
    </div>)
}

function UserPane({ p, email, roles, contacts, self, onClose, reload }: { p: P; email: string; roles: RoleDef[]; contacts: C[]; self: boolean; onClose: () => void; reload: () => Promise<void> }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [ask, setAsk] = useState<null | 'show' | 'send'>(null)
  const [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState<{ email: string; password: string } | null>(null)
  const roleKey = p.role_key ?? p.role

  async function patch(v: Partial<P>) {
    const { error } = await supabase.from('profiles').update(v).eq('id', p.id)
    setMsg(error ? { ok: false, text: error.message.replace(/^.*: /, '') } : { ok: true, text: 'Enregistré.' })
    await reload()
  }
  async function newPassword(send: boolean) {
    setAsk(null); setMsg(null); setBusy(true)
    const { data, error } = await supabase.functions.invoke('admin-users', { body: { action: 'reset_password', id: p.id, send } })
    setBusy(false)
    if (error || !data) return setMsg({ ok: false, text: await apiError(error, 'Mot de passe non modifié. Réessaie.') })
    if (data.emailed) return setMsg({ ok: true, text: `Nouveau mot de passe envoyé à ${data.email}. La personne le changera à sa prochaine connexion.` })
    if (send) setMsg({ ok: false, text: 'L’e-mail n’a pas pu partir : voici le mot de passe à lui transmettre.' })
    setFresh({ email: data.email || email, password: data.password })
  }
  const linkable = contacts.filter((c) => (p.role === 'calibreur' ? c.type === 'Calibreur' : c.type === 'Technicien' || c.type === 'Partenaire technicien'))

  return (
    <div className="ux-pane-bg" onClick={onClose}>
      <aside className="ux-pane" role="dialog" aria-modal="true" aria-label="Fiche utilisateur" onClick={(e) => e.stopPropagation()}>
        <div className="ux-pane-head">
          <span className="ux-av" style={{ background: colorOf(p.id), width: 52, height: 52, fontSize: 17 }}>{initials(p.nom, email)}</span>
          <div className="ux-who"><b style={{ fontSize: 17 }}>{p.nom || email || '—'}</b><span>{email || '—'}</span></div>
          <button className="close" onClick={onClose} aria-label="Fermer">✕</button>
        </div>
        {!p.active && <span className="chip orange" style={{ alignSelf: 'flex-start' }}>En attente d’activation</span>}

        <label>Nom<input defaultValue={p.nom ?? ''} onBlur={(e) => e.target.value !== (p.nom ?? '') && patch({ nom: e.target.value })} /></label>

        <h3>Rôle et accès</h3>
        <RoleOptions roles={roles} value={roleKey} onChange={(k) => patch('role_key' in p ? { role_key: k } : { role: k as P['role'] })} />

        {(p.role === 'technicien' || p.role === 'calibreur') && (
          <label>Fiche contact liée<select value={p.contact_id ?? ''} onChange={(e) => patch({ contact_id: e.target.value || null })}>
            <option value="">— aucune</option>{linkable.map((c) => <option key={c.id} value={c.id}>{`${c.prenom} ${c.nom}`.trim()} · {c.type}</option>)}</select></label>)}

        <label className="ux-switch" style={{ marginTop: 18 }}>
          <div><b>Compte actif</b><span>{self ? 'Tu ne peux pas désactiver ton propre compte.' : 'Désactivé, la personne ne peut plus se connecter.'}</span></div>
          <input type="checkbox" checked={p.active} disabled={self} onChange={(e) => patch({ active: e.target.checked })} />
        </label>

        <h3>Mot de passe</h3>
        {ask ? (
          <div>
            <p className="muted small">{ask === 'send' ? 'Envoyer un nouveau mot de passe par e-mail ?' : 'Générer un nouveau mot de passe ?'} L’ancien ne marchera plus.</p>
            <div className="actions"><button className="btn" onClick={() => setAsk(null)}>Non</button><button className="btn primary" disabled={busy} onClick={() => void newPassword(ask === 'send')}>{busy ? '…' : 'Oui'}</button></div>
          </div>
        ) : (
          <div className="actions" style={{ justifyContent: 'flex-start' }}>
            {email && <button className="btn" onClick={() => { setFresh(null); setMsg(null); setAsk('send') }}>✉️ Envoyer par e-mail</button>}
            <button className="btn" onClick={() => { setFresh(null); setMsg(null); setAsk('show') }}>🔑 Générer et afficher</button>
          </div>)}
        {fresh && (
          <div className="ux-creds" role="status">
            <p className="alert-o">Il ne sera plus affiché : copie-le maintenant.</p>
            <label>Identifiant<input readOnly value={fresh.email} className="mono" onFocus={(e) => e.target.select()} /></label>
            <label>Mot de passe<input readOnly value={fresh.password} className="mono" onFocus={(e) => e.target.select()} /></label>
            <div className="actions"><button className="btn" onClick={() => void navigator.clipboard?.writeText(`Identifiant : ${fresh.email}\nMot de passe : ${fresh.password}`)}>Copier les deux</button><button className="btn primary" onClick={() => setFresh(null)}>Terminé</button></div>
          </div>)}
        {msg && <p className={msg.ok ? 'okmsg' : 'error'} role="status">{msg.text}</p>}
      </aside>
    </div>)
}
