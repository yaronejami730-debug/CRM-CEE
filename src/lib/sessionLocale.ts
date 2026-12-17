import type { Session } from '@supabase/supabase-js'

// 11/12/2026 : session enregistrée sur l'appareil par supabase-js (localStorage, clé « sb-<projet>-auth-token »), relue SANS réseau.
// Sert au démarrage de l'app installée quand le jeton d'accès est périmé et que le réseau est faible ou coupé : supabase-js retente alors le
// rafraîchissement ~30 s, ou renvoie « pas de session » sur une erreur réseau. Dans ces deux cas l'utilisateur N'EST PAS déconnecté :
// on ouvre l'app avec cette session (les données viennent du cache de l'appareil) au lieu de l'écran de connexion ou d'un « Chargement… » sans fin.
// Une vraie déconnexion (SIGNED_OUT, jeton révoqué) efface cette clé : on retombe alors sur l'écran de connexion.
export function cleSession(url: string, cle?: string): string {
  if (cle) return cle
  try { return `sb-${new URL(url).hostname.split('.')[0]}-auth-token` } catch { return '' }
}

export function lireSessionLocale(brut: string | null): Session | null {
  if (!brut) return null
  try {
    const s = JSON.parse(brut) as Partial<Session> | null
    return s && typeof s.refresh_token === 'string' && s.refresh_token && typeof s.access_token === 'string' && typeof s.user?.id === 'string' && s.user.id ? (s as Session) : null
  } catch { return null }
}

export function sessionEnregistree(url: string, cle?: string): Session | null {
  try { const k = cleSession(url, cle); return k ? lireSessionLocale(localStorage.getItem(k)) : null } catch { return null }
}
