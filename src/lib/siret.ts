// Recherche d'une entreprise par SIRET (API publique « Recherche d'entreprises », sans clé) : société, code postal, ville.
export const cleanSiret = (s: string) => s.replace(/\D/g, '').slice(0, 14)

// Clé de Luhn (les SIRET de La Poste font exception : leur somme est un multiple de 5)
export function siretValide(s: string): boolean {
  if (!/^\d{14}$/.test(s)) return false
  let sum = 0
  for (let i = 0; i < 14; i++) { let n = +s[i]!; if (i % 2 === 0) { n *= 2; if (n > 9) n -= 9 } sum += n }
  return sum % 10 === 0 || (s.startsWith('356000000') && sum % 5 === 0)
}

export interface Entreprise { societe: string; code_postal: string; ville: string; dirigeant: string }

export async function chercherSiret(siret: string): Promise<Entreprise | null> {
  const r = await fetch(`https://recherche-entreprises.api.gouv.fr/search?q=${siret}&per_page=1`)
  if (!r.ok) throw new Error('Service indisponible')
  const x = ((await r.json()) as { results?: { nom_complet?: string; siege?: { siret?: string; code_postal?: string; libelle_commune?: string }; matching_etablissements?: { siret?: string; code_postal?: string; libelle_commune?: string }[]; dirigeants?: { nom?: string; prenoms?: string; type_dirigeant?: string }[] }[] }).results?.[0]
  if (!x) return null
  const e = [x.siege, ...(x.matching_etablissements ?? [])].find((s) => s?.siret === siret)
  if (!e) return null
  const d = x.dirigeants?.find((p) => p.type_dirigeant === 'personne physique')
  const cap = (s: string) => s.toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase())
  return { societe: x.nom_complet ?? '', code_postal: e.code_postal ?? '', ville: e.libelle_commune ?? '', dirigeant: d ? `${cap((d.prenoms ?? '').split(',')[0]!.trim())} ${cap(d.nom ?? '')}`.trim() : '' }
}

export interface Societe { siret: string; societe: string; code_postal: string; ville: string }
/** Autocomplétion : sociétés dont le nom ou le SIRET correspond (API publique « Recherche d'entreprises », sans clé). 5 résultats au plus ; [] sous 3 caractères. */
export async function rechercherSocietes(q: string, signal?: AbortSignal): Promise<Societe[]> {
  const t = q.trim()
  if (t.length < 3) return []
  const r = await fetch(`https://recherche-entreprises.api.gouv.fr/search?q=${encodeURIComponent(t)}&per_page=5&etat_administratif=A`, { signal })
  if (!r.ok) throw new Error('Service indisponible')
  const x = ((await r.json()) as { results?: { nom_complet?: string; siege?: { siret?: string; code_postal?: string; libelle_commune?: string } }[] }).results ?? []
  return x.flatMap((e) => e.siege?.siret && e.nom_complet ? [{ siret: e.siege.siret, societe: e.nom_complet, code_postal: e.siege.code_postal ?? '', ville: e.siege.libelle_commune ?? '' }] : [])
}
