// 15/12/2026 (latence) : appel de la fonction technicien, dans un petit fichier à part (TechCrm n'est plus tiré dans le paquet principal)
import { supabase } from '../supabase'

const FN = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/technicien`

export async function appelerTech<T>(body: Record<string, unknown>, brut = false): Promise<T> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new Error('Non connecté.')
  let r: Response
  try { r = await fetch(FN, { method: 'POST', headers: { Authorization: `Bearer ${token}`, apikey: import.meta.env.VITE_SUPABASE_ANON_KEY, 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }) }
  catch { throw new Error('Connexion impossible. Vérifiez votre réseau.') }
  if (brut && r.ok) return (await r.blob()) as T
  const j = (await r.json().catch(() => ({}))) as T & { error?: string }
  if (!r.ok) throw new Error(j.error ?? 'Une erreur est survenue. Réessayez.')
  return j
}
