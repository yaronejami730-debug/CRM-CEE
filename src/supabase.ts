import { createClient } from '@supabase/supabase-js'

// Aucun verrou entre onglets : avec l'option « lock », Safari gèle les onglets en arrière-plan, l'onglet qui tient le verrou ne le rend jamais
// et tous les autres restent sur « Chargement… » (constaté le 4 nov. 2026 : 21 demandes en attente derrière un seul onglet).
// supabase-js ≥ 2.117 coordonne lui-même le rafraîchissement du jeton, sans verrou.
export const supabase = createClient(
  import.meta.env.VITE_SUPABASE_URL as string,
  import.meta.env.VITE_SUPABASE_ANON_KEY as string,
)
