// 16/12/2026 (propriétaire) : la Vérif BDG se met à jour EN DIRECT (CRM et saisie), sans recharger la page.
// Canal Realtime « broadcast » : il ne transporte que { id du dossier, état }. Rien n'est stocké. À la réception,
// l'événement de fenêtre « verif-bdg-maj » prévient les écrans ouverts (fiche, listes).
import type { SupabaseClient } from '@supabase/supabase-js'

export type MajBdg = { id: string; v: string | null }
let canal: ReturnType<SupabaseClient['channel']> | null = null

/** À appeler une fois par application (CRM : AppShell ; saisie : page racine). Renvoie de quoi fermer. */
export function ecouterBdg(client: () => Promise<SupabaseClient | null>): () => void {
  let fini = false, c: SupabaseClient | null = null
  void client().then((x) => {
    if (fini || !x) return
    c = x
    canal = x.channel('verif-bdg').on('broadcast', { event: 'maj' }, ({ payload }) => {
      const p = payload as Partial<MajBdg> | null
      if (p && typeof p.id === 'string') window.dispatchEvent(new CustomEvent<MajBdg>('verif-bdg-maj', { detail: { id: p.id, v: typeof p.v === 'string' ? p.v : null } }))
    }).subscribe()
  })
  return () => { fini = true; if (c && canal) void c.removeChannel(canal); canal = null }
}

/** Prévient les autres écrans ouverts (et cet écran-ci) d'un changement de Vérif BDG. */
export function annoncerBdg(m: MajBdg) {
  window.dispatchEvent(new CustomEvent<MajBdg>('verif-bdg-maj', { detail: m }))
  if (canal) void canal.send({ type: 'broadcast', event: 'maj', payload: m })
}

/** Écoute locale (fiche, listes) */
export function surMajBdg(f: (m: MajBdg) => void): () => void {
  const h = (e: Event) => f((e as CustomEvent<MajBdg>).detail)
  window.addEventListener('verif-bdg-maj', h)
  return () => window.removeEventListener('verif-bdg-maj', h)
}
