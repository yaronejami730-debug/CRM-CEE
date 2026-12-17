// 16/12/2026 (propriétaire : « le témoin qu'on est en train d'écrire, comme WhatsApp ») : signal « … écrit » entre la saisie et le CRM.
// Canal Realtime « broadcast » propre au dossier : il ne transporte AUCUN texte, seulement « untel écrit ». Rien n'est stocké.
import type { SupabaseClient } from '@supabase/supabase-js'

export function canalEcrit(client: () => Promise<SupabaseClient | null>, dossierId: string, moi: 'saisie' | 'bureau', surAutre: (qui: 'saisie' | 'bureau') => void) {
  let ch: ReturnType<SupabaseClient['channel']> | null = null, c: SupabaseClient | null = null, fini = false, dernier = 0
  void client().then((x) => {
    if (fini || !x) return
    c = x
    ch = x.channel(`ecrit-${dossierId}`).on('broadcast', { event: 'ecrit' }, ({ payload }) => { const q = (payload as { qui?: string } | null)?.qui; if ((q === 'saisie' || q === 'bureau') && q !== moi) surAutre(q) }).subscribe()
  })
  return {
    /** à appeler à chaque frappe : un signal toutes les 2 s au plus */
    signaler() { const t = Date.now(); if (!ch || t - dernier < 2000) return; dernier = t; void ch.send({ type: 'broadcast', event: 'ecrit', payload: { qui: moi } }) },
    fermer() { fini = true; if (c && ch) void c.removeChannel(ch) },
  }
}

/** Client Realtime léger pour la saisie (pas de session, clé publique) */
let saisieClient: Promise<SupabaseClient | null> | null = null
export function clientSaisie(): Promise<SupabaseClient | null> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined, cle = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined
  if (!url || !cle) return Promise.resolve(null)
  saisieClient ??= import('@supabase/supabase-js').then(({ createClient }) => createClient(url, cle, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } })).catch(() => null)
  return saisieClient
}
