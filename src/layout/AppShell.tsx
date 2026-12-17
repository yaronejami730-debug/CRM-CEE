import { Suspense } from 'react'
import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { supabase } from '../supabase'
import { useAuth } from '../lib/auth'
import { warmUpGeolocation } from '../lib/geo'
import { listOps } from '../offline/outbox'
import { LogOut, MoreHorizontal } from '../ui/icons'
import { navItems } from './nav'
import { useBarreClavier } from '../lib/barreClavier'
import ClocheCrm from './ClocheCrm'
import { ecouterBdg } from '../lib/bdgDirect'

const initials = (s: string) => s.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('')

// Cadre commun : barre latérale (ordinateur) / barre d'onglets en bas (téléphone).
export default function AppShell() {
  useBarreClavier()   // 15/12/2026 : barre du bas iPhone (voir src/lib/barreClavier.ts)
  const { role, roleLabel, can, profile, session, isStaff } = useAuth()
  const all = navItems(can, role)
  // Peu d'écrans (technicien, calibreur…) : tout reste visible ; sinon les écrans secondaires vont dans « Plus ».
  const main = all.length > 4 ? all.filter((i) => !i.plus) : all
  const plus = all.length > 4 ? all.filter((i) => i.plus) : []
  const loc = useLocation()
  const plusActif = plus.some((i) => loc.pathname.startsWith(i.to))
  const [ouvert, setOuvert] = useState(plusActif)
  const [feuille, setFeuille] = useState(false)
  useEffect(() => { setFeuille(false) }, [loc.pathname])
  const cls = ({ isActive }: { isActive: boolean }) => (isActive ? 'nav on' : 'nav')
  const name = profile.nom ?? session.user.email ?? ''
  const signOut = async () => {
    const uid = session.user.id
    const n = (await listOps()).filter((o) => o.uid === uid).length
    if (n > 0 && !window.confirm(`${n} élément(s) (photos, étapes…) ne sont pas encore envoyés. Ils restent sur cet appareil et partiront à ta prochaine connexion. Se déconnecter quand même ?`)) return
    await supabase.auth.signOut()
  }
  useEffect(() => { void warmUpGeolocation() }, [])
  // 16/12/2026 : Vérif BDG en direct (voir src/lib/bdgDirect.ts)
  useEffect(() => (isStaff ? ecouterBdg(async () => supabase) : undefined), [isStaff])
  // 28/11/2026 : pastille rouge « Leads » = leads à traiter (mise à jour chaque minute)
  const [nLeads, setNLeads] = useState(0)
  const voitLeads = all.some((i) => i.to === '/leads')
  useEffect(() => {
    if (!voitLeads) return
    const lire = () => { void supabase.rpc('crm_leads_a_traiter').then(({ data }) => setNLeads(typeof data === 'number' ? data : 0)) }
    lire(); const t = window.setInterval(() => { if (!document.hidden) lire() }, 60_000)
    return () => window.clearInterval(t)
  }, [voitLeads, loc.pathname])
  const badge = (to: string) => (to === '/leads' && nLeads > 0 ? <span className="nav-badge" aria-label={`${nLeads} à traiter`}>{nLeads > 99 ? '99+' : nLeads}</span> : null)

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="side-logo"><img className="logo-img" src="/logo-couleur.png" alt="Eco Habitat" /></div>
        <nav aria-label="Navigation principale">
          {main.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cls({ isActive: isActive || (!!i.actifSur && loc.pathname.startsWith(i.actifSur)) })}><span className="nav-l"><span className="nav-ic">{i.icon}</span>{i.label}</span>{badge(i.to)}</NavLink>)}
          {plus.length > 0 && <>
            <button type="button" className={`nav nav-plus${plusActif ? ' on-plus' : ''}`} aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}><span className="nav-l"><MoreHorizontal />Plus</span><span aria-hidden="true">{ouvert ? '▴' : '▾'}</span></button>
            {ouvert && plus.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive ? 'nav sub on' : 'nav sub')}><span className="nav-l">{i.icon}{i.label}</span></NavLink>)}
          </>}
        </nav>
        <div className="side-user">
          <div className="side-who"><span className="avatar" aria-hidden="true">{initials(name)}</span>
            <div><b>{name}</b><span>{roleLabel}</span></div></div>
          <button className="nav out" onClick={signOut}><span className="nav-l"><LogOut />Déconnexion</span></button>
        </div>
      </aside>

      {/* 16/12/2026 : cloche de notifications du bureau (staff seulement) */}
      {isStaff && <ClocheCrm />}
      <div className="content"><Suspense fallback={<p className="muted" style={{ textAlign: 'center', marginTop: '20vh' }}>Chargement…</p>}><Outlet /></Suspense></div>

      <nav className="tabbar" aria-label="Navigation principale">
        {main.map((i) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => (isActive || (!!i.actifSur && loc.pathname.startsWith(i.actifSur)) ? 'tb on' : 'tb')}>{i.icon}<span>{i.short ?? i.label}</span>{badge(i.to)}</NavLink>)}
        {plus.length > 0
          ? <button className={plusActif ? 'tb on' : 'tb'} aria-expanded={feuille} onClick={() => setFeuille((f) => !f)}><MoreHorizontal /><span>Plus</span></button>
          : <button className="tb" onClick={signOut}><LogOut /><span>Quitter</span></button>}
      </nav>
      {feuille && <div className="plus-fond" onClick={() => setFeuille(false)} aria-hidden="true" />}
      {feuille && <div className="plus-sheet" role="menu" onKeyDown={(e) => { if (e.key === 'Escape') setFeuille(false) }}>
        {plus.map((i) => <NavLink key={i.to} to={i.to} end={i.end} role="menuitem" onClick={() => setFeuille(false)} className={({ isActive }) => (isActive ? 'ps on' : 'ps')}>{i.icon}<span>{i.label}</span></NavLink>)}
        <button className="ps" role="menuitem" onClick={signOut}><LogOut /><span>Déconnexion</span></button>
      </div>}
    </div>
  )
}
