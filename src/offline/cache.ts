import { db } from './db'
import { supabase } from '../supabase'

const withTimeout = <T,>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))])

// Identifiant de l'utilisateur connecté, tenu à jour par AuthProvider : évite de relire la session à chaque lecture
let uidMemo: string | undefined
export const setCacheUid = (id: string | undefined) => { uidMemo = id }

// Lecture réseau d'abord ; en cas d'échec / hors ligne : dernière valeur connue.
export async function cached<T>(rawKey: string, fetcher: () => Promise<T>): Promise<T> {
  // Stockage local ou session qui ne répondent pas (Safari, onglet qui bloque la base) : on lit directement sur le réseau, sans cache
  const d = await withTimeout(db(), 3000).catch(() => null)
  const uid = uidMemo ?? await withTimeout(supabase.auth.getSession(), 5000).then((r) => r.data.session?.user.id).catch(() => undefined)
  if (!d || !uid) return withTimeout(fetcher(), 8000)
  // clé propre à l'utilisateur : jamais de donnée d'un autre compte sur le même appareil
  const key = `${uid}|${rawKey}`
  if (navigator.onLine) {
    try {
      const value = await withTimeout(fetcher(), 8000)
      await d.put('cache', { key, value, at: Date.now() }).catch(() => undefined)
      return value
    } catch (e) {
      // 11/12/2026 : lecture IndexedDB bornée (une base bloquée laissait « Chargement… » sans fin)
      const c = await withTimeout(d.get('cache', key), 1500).catch(() => undefined)
      if (c) return c.value as T
      throw e
    }
  }
  const c = await withTimeout(d.get('cache', key), 1500).catch(() => undefined)
  if (c) return c.value as T
  throw new Error('hors ligne, donnée non disponible')
}

// Démarrage rapide : si une valeur est déjà enregistrée sur l'appareil, elle est rendue tout de suite et le réseau la rafraîchit en arrière-plan
// (onFresh reçoit la valeur à jour). Sans valeur enregistrée (première connexion), lecture réseau comme cached().
export async function cachedFast<T>(rawKey: string, fetcher: () => Promise<T>, onFresh: (v: T) => void): Promise<T> {
  const d = await withTimeout(db(), 2000).catch(() => null)
  const uid = uidMemo
  if (d && uid) {
    const key = `${uid}|${rawKey}`
    const c = await withTimeout(d.get('cache', key), 1500).catch(() => undefined)
    if (c) {
      void withTimeout(fetcher(), 10000).then(async (v) => { await d.put('cache', { key, value: v, at: Date.now() }).catch(() => undefined); onFresh(v) }).catch(() => undefined)
      return c.value as T
    }
  }
  return cached(rawKey, fetcher)
}

export async function sbData<T>(q: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await q
  if (error) throw error
  return data as T
}

export async function clearCache() { await (await db()).clear('cache') }

// Après une écriture faite sans réseau : la dernière valeur connue est corrigée localement, pour que l'écran reflète la modification tout de suite.
export async function patchCache<T>(rawKey: string, patch: (value: T) => T) {
  const d = await db()
  const key = `${(await supabase.auth.getSession()).data.session?.user.id ?? 'anon'}|${rawKey}`
  const c = await d.get('cache', key)
  if (c) await d.put('cache', { ...c, value: patch(c.value as T) })
}

// Message utile pour l'écran : distingue « hors ligne » d'une vraie erreur serveur (table absente, droits…)
export function describeLoadError(e: unknown, what: string): string {
  if (!navigator.onLine) return `${what} indisponible hors ligne : ouvre l'application une première fois avec du réseau.`
  const err = e as { message?: string; code?: string } | null
  const msg = err?.message ?? String(e)
  if (err?.code === '42P01' || err?.code === 'PGRST205' || /does not exist|schema cache/i.test(msg))
    return `${what} : la base n'est pas à jour (table introuvable). Exécute les migrations SQL du dossier supabase/ dans l'ordre (01 → 07).`
  if (err?.code === '42501' || /permission denied|row-level security/i.test(msg)) return `${what} : accès refusé par la base (droits / rôle).`
  if (err?.code === '23514' && /plaque/i.test(msg)) return `${what} : la plaque est obligatoire à partir du statut « Planifié ». Renseigne-la (format AA-123-AA).`
  void msg // le détail technique n'est pas affiché (reconnaissance de schéma)
  return `${what} : erreur serveur. Réessaie ; si le problème persiste, contacte l’administrateur.`
}
