import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import { supabase } from '../supabase'
import type { Profile } from '../dossiers/types'
import { cached, cachedFast, clearCache, sbData, setCacheUid } from '../offline/cache'
import { sessionEnregistree } from './sessionLocale'
import { recharger } from './recharger'
import MfaChallenge from './MfaChallenge'
import ChangePassword from './ChangePassword'
import { roleRef } from '../offline/role'
import { DEFAULT_ROLES, resolveRole, type Perm, type RoleDef } from './permissions'

interface Ctx { session: Session; profile: Profile; isAdmin: boolean; isOperateur: boolean; isStaff: boolean; role: Profile['role']; roles: RoleDef[]; roleLabel: string; can: (p: Perm) => boolean; reloadRoles: () => Promise<void> }
export const AuthCtx = createContext<Ctx | null>(null)
export const useAuth = () => useContext(AuthCtx)!

// Toute attente du démarrage est bornée : un appel réseau ou un verrou qui ne répond jamais ne doit pas laisser l'écran sur « Chargement… ».
const borne = <T,>(p: PromiseLike<T>, ms: number): Promise<T> =>
  new Promise<T>((ok, ko) => { const t = setTimeout(() => ko(new Error('timeout')), ms); Promise.resolve(p).then((v) => { clearTimeout(t); ok(v) }, (e) => { clearTimeout(t); ko(e) }) })

// Écran d'attente : au-delà de 6 s, un bouton relance l'application ; au-delà de 30 s, elle se relance toute seule (une seule fois par minute)
function Chargement() {
  const [lent, setLent] = useState(false)
  useEffect(() => {
    const a = setTimeout(() => setLent(true), 6000)
    const b = setTimeout(() => {
      if (navigator.onLine === false) return   // 11/12/2026 : sans réseau, recharger ne sert à rien (et tournait en boucle)
      try { const last = Number(sessionStorage.getItem('reload-attente') ?? 0); if (Date.now() - last > 60_000) { sessionStorage.setItem('reload-attente', String(Date.now())); void recharger() } } catch { /* stockage indisponible */ }
    }, 30000)
    return () => { clearTimeout(a); clearTimeout(b) }
  }, [])
  return (
    <div className="center">Chargement…
      {lent && <><br /><span className="muted">C’est plus long que d’habitude.</span><br /><button className="btn primary" style={{ marginTop: 12 }} onClick={() => void recharger()}>Recharger</button></>}
    </div>
  )
}

function Notice({ title, text, onRetry }: { title: string; text: string; onRetry?: () => void }) {
  // 11/12/2026 : « Réessayer » en premier quand l'échec peut venir du réseau : « Se déconnecter » faisait perdre la session pour rien
  return (
    <div className="login">
      <img className="logo-img big" src="/logo-couleur.png" alt="Eco Habitat" />
      <div className="card login-card"><h1>{title}</h1><p className="muted">{text}</p>
        {onRetry && <button className="btn primary" onClick={onRetry}>Réessayer</button>}
        <button className={onRetry ? 'btn' : 'btn primary'} style={onRetry ? { marginTop: 8 } : undefined} onClick={() => supabase.auth.signOut()}>Se déconnecter</button></div>
    </div>
  )
}

export function AuthProvider({ children, login }: { children: ReactNode; login: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined)
  const [profile, setProfile] = useState<Profile | null | 'error'>(null)
  const [needMfa, setNeedMfa] = useState<boolean | null>(null)
  const [roles, setRoles] = useState<RoleDef[]>(DEFAULT_ROLES)
  const [essaiProfil, setEssaiProfil] = useState(0)   // 11/12/2026 : relance la lecture du profil (bouton « Réessayer », retour du réseau)
  // Rôles configurables : si la table n'existe pas encore ou est illisible, on retombe sur les droits d'origine de chaque rôle
  const reloadRoles = useCallback(async () => {
    try {
      const r = await cached('roles', () => sbData<RoleDef[]>(supabase.from('roles').select('key,label,base,permissions,system').order('system', { ascending: false }).order('label')))
      if (r?.length) setRoles(r)
    } catch { /* droits d'origine */ }
  }, [])

  useEffect(() => {
    // 11/12/2026 : app rouverte plus d'une heure après (jeton d'accès périmé) avec un réseau faible ou coupé. supabase-js retente alors le
    // rafraîchissement ~30 s (les deux bornes de 10 s expiraient avant → « Chargement… », puis rechargement à 30 s, en boucle), ou répond
    // « pas de session » sur l'erreur réseau (→ écran de connexion à tort). Désormais : la session enregistrée sur l'appareil (sessionLocale.ts)
    // ouvre l'app au bout de 4 s si supabase-js n'a pas répondu, et remplace un « pas de session » dû à une erreur. Seule une vraie
    // déconnexion (SIGNED_OUT, qui efface la session enregistrée) ramène à l'écran de connexion.
    const locale = () => sessionEnregistree(import.meta.env.VITE_SUPABASE_URL as string, (supabase.auth as unknown as { storageKey?: string }).storageKey)
    // Un simple rafraîchissement de jeton (toutes les ~50 min, ou déclenché par un autre onglet) ne doit pas remettre l'écran en « Chargement… » :
    // la session n'est remplacée que si l'utilisateur change ou si elle apparaît / disparaît.
    // 11/12/2026 : la session est aussi remplacée quand must_change change (sinon l'écran « nouveau mot de passe » restait affiché)
    const garder = (s: Session | null) => setSession((prev) => (prev && s && prev.user.id === s.user.id && prev.user.user_metadata?.must_change === s.user.user_metadata?.must_change ? prev : s))
    supabase.auth.getSession()
      .then(({ data, error }) => garder(data.session ?? (error ? locale() : null)))
      .catch(() => { const l = locale(); if (l) garder(l) })
    const t = setTimeout(() => { const l = locale(); if (l) setSession((prev) => (prev === undefined ? l : prev)) }, 4000)
    const { data } = supabase.auth.onAuthStateChange((e, s) => {
      if (e === 'SIGNED_OUT') { void clearCache(); setSession(null); return }
      if (!s && locale()) return   // INITIAL_SESSION « vide » après une erreur réseau : la session est toujours là, on ne déconnecte pas
      garder(s)
    })
    return () => { clearTimeout(t); data.subscription.unsubscribe() }
  }, [])

  // Niveau d'assurance : si le compte a un 2e facteur et que la session n'est qu'au niveau 1, on demande le code AVANT tout le reste
  const checkAal = useCallback(async () => {
    // Si la vérification échoue ou n'aboutit pas, on n'ouvre pas pour autant les données : la base exige elle-même le niveau aal2 (is_admin)
    try {
      const { data, error } = await borne(supabase.auth.mfa.getAuthenticatorAssuranceLevel(), 8000)
      setNeedMfa(!error && data?.nextLevel === 'aal2' && data.currentLevel !== 'aal2')
    } catch { setNeedMfa(false) }
  }, [])
  useEffect(() => { if (session) { setNeedMfa(null); void checkAal() } else setNeedMfa(null) }, [session?.user.id, checkAal]) // eslint-disable-line react-hooks/exhaustive-deps

  const userId = session?.user.id
  useEffect(() => {
    if (!userId || needMfa !== false) { setProfile(null); return }
    let actif = true   // une réponse arrivée après un changement d'utilisateur ou un démontage est ignorée
    setCacheUid(userId)
    const admin = (p: Profile | null) => { roleRef.admin = (p?.role === 'admin' || p?.role === 'operateur') && p.active !== false }
    // Cache d'abord : au deuxième passage l'écran s'ouvre tout de suite depuis l'appareil, puis profil et rôles sont rafraîchis en arrière-plan
    // (un compte désactivé ou un rôle modifié est donc pris en compte dès la réponse du serveur ; la base applique de toute façon les droits).
    const lireProfil = () => sbData<Profile | null>(supabase.from('profiles').select('*').eq('id', userId).maybeSingle())
    const lireRoles = () => sbData<RoleDef[]>(supabase.from('roles').select('key,label,base,permissions,system').order('system', { ascending: false }).order('label'))
    const profil = cachedFast(`profile:${userId}`, lireProfil, (p) => { if (actif) { admin(p); setProfile(p ?? 'error') } })
    const rolesP = cachedFast('roles', lireRoles, (r) => { if (actif && r?.length) setRoles(r) }).catch(() => null)
    Promise.all([profil, rolesP]).then(([p, r]) => { if (!actif) return; if (r?.length) setRoles(r); admin(p); setProfile(p ?? 'error') }).catch(() => { if (actif) setProfile('error') })
    return () => { actif = false }
  }, [userId, needMfa, essaiProfil])
  // 11/12/2026 : profil illisible (coupure) → nouvel essai tout seul au retour du réseau
  useEffect(() => {
    if (profile !== 'error') return
    const f = () => { setProfile(null); setEssaiProfil((n) => n + 1) }
    window.addEventListener('online', f)
    return () => window.removeEventListener('online', f)
  }, [profile])

  if (session === undefined) return <Chargement />
  if (!session) return <>{login}</>
  if (needMfa === null) return <Chargement />
  if (needMfa) return <MfaChallenge onDone={() => { setNeedMfa(false) }} />
  if (session.user.user_metadata?.must_change === true) return <ChangePassword onDone={() => undefined} />
  if (profile === null) return <Chargement />
  // Échec fermé : jamais de rôle « par défaut » en cas d'erreur
  if (profile === 'error') return <Notice title="Profil introuvable" text="Impossible de lire ton profil. Vérifie ta connexion, puis appuie sur « Réessayer ». Si le problème persiste, contacte l’administrateur." onRetry={() => { setProfile(null); setEssaiProfil((n) => n + 1) }} />
  if (profile.active === false) return <Notice title="Compte en attente d’activation" text="Ton compte a bien été créé. L’administrateur doit l’activer avant que tu puisses accéder aux dossiers." />
  const def = resolveRole(roles, profile)
  return <AuthCtx.Provider value={{ session, profile, isAdmin: profile.role === 'admin', isOperateur: profile.role === 'operateur', isStaff: profile.role === 'admin' || profile.role === 'operateur', role: profile.role, roles, roleLabel: def.label, can: (p) => def.permissions.includes(p), reloadRoles }}>{children}</AuthCtx.Provider>
}
