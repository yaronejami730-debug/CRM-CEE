import { supabase } from '../supabase'

/** Buckets de stockage dont les fichiers d'un dossier sont retirés après la suppression. */
export const BUCKETS = ['photos', 'dossier-docs', 'client-docs', 'exports'] as const
export type Bucket = (typeof BUCKETS)[number]

/** Lit la réponse de `supprimer_dossier` : un tableau de chemins par bucket, jamais autre chose. */
export function fichiersParBucket(raw: unknown): Record<Bucket, string[]> {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const out = {} as Record<Bucket, string[]>
  for (const b of BUCKETS) {
    const v = o[b]
    out[b] = Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : []
  }
  return out
}

/** Le numéro saisi confirme-t-il bien le dossier ? Majuscules, espaces et tirets ignorés. */
export const confirmeNumero = (saisie: string, numero: string) => saisie.replace(/[\s-]/g, '').toUpperCase() === numero.replace(/[\s-]/g, '').toUpperCase()

/**
 * Supprime le dossier (fonction SQL réservée au super administrateur, tracée dans le journal) puis retire ses fichiers du stockage.
 * Un fichier qui ne peut pas être retiré n'empêche rien : le dossier est déjà parti, le chemin reste dans le journal.
 */
export async function supprimerDossier(id: string): Promise<{ fichiers: number; restes: number }> {
  const { data, error } = await supabase.rpc('supprimer_dossier', { p_id: id })
  if (error) throw new Error(error.code === '42501' ? 'Suppression réservée au super administrateur.' : error.message)
  const parBucket = fichiersParBucket(data)
  let fichiers = 0, restes = 0
  for (const b of BUCKETS) {
    const paths = parBucket[b]
    if (!paths.length) continue
    fichiers += paths.length
    const r = await supabase.storage.from(b).remove(paths)
    if (r.error) restes += paths.length
  }
  return { fichiers, restes }
}
