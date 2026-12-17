// Aperçu de mise en page SANS connexion ni base : dev uniquement (preview.html n'est pas dans le build).
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { AuthCtx } from './lib/auth'
import { DEFAULT_ROLES } from './lib/permissions'
import AppShell from './layout/AppShell'
import DossierForm from './dossiers/DossierForm'
import { PlusIcon, SearchIcon } from './Icons'
import RolesAdmin from './admin/RolesAdmin'
import UsersAdmin from './admin/UsersAdmin'
import GuideCalibrage from './tech/GuideCalibrage'
import { BandeauCalibrage } from './tech/TechPage'
import './theme.css'

const fake = { session: { user: { id: 'x', email: 'test@exemple.fr' } } as unknown as Session, profile: { id: 'x', role: 'admin' as const, nom: 'Compte test' }, isAdmin: true, isOperateur: false, isStaff: true, role: 'admin' as const, roles: DEFAULT_ROLES, roleLabel: 'Super administrateur', can: () => true, reloadRoles: async () => {} }
const params = new URLSearchParams(location.search)

function Page() {
  return (
    <div className="app">
      <header className="brand-only"><img className="logo-img" src="/logo-couleur.png" alt="" /></header>
      <div className="toolbar">
        <div className="searchbox"><SearchIcon /><input className="search" type="search" placeholder="Rechercher une plaque…" /></div>
        <button className="btn primary add"><PlusIcon /> Nouveau dossier</button>
        <div className="row2"><select><option>Tous les statuts</option></select><select><option>Tous les techniciens</option></select></div>
      </div>
      <main><h1 className="page-title">Dossiers <span>1</span></h1>
        <div className="card dos"><div className="top"><span className="plate-badge">AB-123-CD</span><span className="badge st">Nouveau</span></div>
          <div className="muted">Renault Clio · Dupont</div><div className="bar"><i style={{ width: '11%' }} /></div></div></main>
      {params.get('sheet') !== '0' && (
        <div className="overlay"><div className="sheet">
          <button className="close" aria-label="Fermer">✕</button>
          <h2>Nouveau dossier</h2>
          <DossierForm techniciens={[]} calibreurs={[]} onSave={async () => {}} onCancel={() => {}} />
        </div></div>)}
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <AuthCtx.Provider value={fake}><MemoryRouter><Routes><Route element={<AppShell />}><Route path="*" element={params.get('page') === 'calib' ? <div style={{ maxWidth: 520, padding: 16 }}><BandeauCalibrage /><BandeauCalibrage compact /></div> : params.get('page') === 'guide' ? <div style={{ maxWidth: 760, padding: 16 }}><GuideCalibrage /></div> : params.get('page') === 'roles' ? <RolesAdmin /> : params.get('page') === 'users' ? <UsersAdmin /> : <Page />} /></Route></Routes></MemoryRouter></AuthCtx.Provider>)
