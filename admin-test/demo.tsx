import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes, Navigate } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { AuthCtx } from '../src/lib/auth'
import { DEFAULT_ROLES } from '../src/lib/permissions'
import AppShell from '../src/layout/AppShell'
import SettingsHub from '../src/admin/SettingsHub'
import TarifsAdmin from '../src/tarifs/TarifsAdmin'
import ParkingsAdmin from '../src/parkings/ParkingsAdmin'
import '../src/theme.css'

const page = new URLSearchParams(location.search).get('page') ?? 'hub'
const path = page === 'tarifs' ? '/reglages/tarifs' : page === 'parkings' ? '/reglages/parkings' : '/reglages'
const v = { session: { user: { id: 'x', email: 'demo@exemple.fr' } } as unknown as Session, profile: { id: 'x', role: 'admin' as const, nom: 'Démo' }, isAdmin: true, isOperateur: false, isStaff: true, role: 'admin' as const, roles: DEFAULT_ROLES, roleLabel: 'Super administrateur', can: () => true, reloadRoles: async () => {} }
createRoot(document.getElementById('root')!).render(
  <AuthCtx.Provider value={v as never}>
    <MemoryRouter initialEntries={[path]}><Routes><Route element={<AppShell />}>
      <Route path="/reglages" element={<SettingsHub />} />
      <Route path="/reglages/tarifs" element={<TarifsAdmin />} />
      <Route path="/reglages/parkings" element={<ParkingsAdmin />} />
      <Route path="*" element={<Navigate to="/reglages" />} />
    </Route></Routes></MemoryRouter>
  </AuthCtx.Provider>)
