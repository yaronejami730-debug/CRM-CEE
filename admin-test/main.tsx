import { useCallback, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import type { Session } from '@supabase/supabase-js'
import { AuthCtx } from '../src/lib/auth'
import { DEFAULT_ROLES, type RoleDef } from '../src/lib/permissions'
import AppShell from '../src/layout/AppShell'
import SettingsHub from '../src/admin/SettingsHub'
import UsersAdmin from '../src/admin/UsersAdmin'
import RolesAdmin from '../src/admin/RolesAdmin'
import { rolesNow } from './fake-supabase'
import '../src/theme.css'

try { Object.defineProperty(navigator, 'geolocation', { value: undefined }) } catch { /* ignoré */ }
const start = new URLSearchParams(location.search).get('page') ?? 'hub'
const path = start === 'users' ? '/reglages/utilisateurs' : start === 'roles' ? '/reglages/roles' : '/reglages'

function Root() {
  const [roles, setRoles] = useState<RoleDef[]>(DEFAULT_ROLES)
  const reloadRoles = useCallback(async () => { setRoles(rolesNow().map((r) => ({ ...r, permissions: [...r.permissions] }))) }, [])
  const v = { session: { user: { id: 'x', email: 'test@exemple.fr' } } as unknown as Session, profile: { id: 'x', role: 'admin' as const, nom: 'Compte test' }, isAdmin: true, isOperateur: false, isStaff: true, role: 'admin' as const, roles, roleLabel: 'Super administrateur', can: () => true, reloadRoles }
  return (
    <AuthCtx.Provider value={v as never}>
      <MemoryRouter initialEntries={[path]}><Routes><Route element={<AppShell />}>
        <Route path="/reglages" element={<SettingsHub />} />
        <Route path="/reglages/utilisateurs" element={<UsersAdmin />} />
        <Route path="/reglages/roles" element={<RolesAdmin />} />
        <Route path="*" element={<SettingsHub />} />
      </Route></Routes></MemoryRouter>
    </AuthCtx.Provider>)
}
createRoot(document.getElementById('root')!).render(<Root />)
