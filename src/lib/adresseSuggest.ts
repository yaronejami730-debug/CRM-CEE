// Autocomplétion d'adresse légère (portail client) : Base Adresse Nationale via la Géoplateforme IGN, gratuite, sans clé.
// Même API que src/rdv/AdresseInput.tsx, sans dépendance au module carte/météo (le portail reste léger).
export interface AdresseProposee { label: string; lat: number; lon: number }

export async function proposerAdresses(q: string, limit = 5, signal?: AbortSignal): Promise<AdresseProposee[]> {
  const r = await fetch(`https://data.geopf.fr/geocodage/search?limit=${limit}&autocomplete=1&q=${encodeURIComponent(q)}`, { signal })
  if (!r.ok) return []
  const j = (await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: { label: string } }[] }
  return (j.features ?? []).map((f) => ({ label: f.properties.label, lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1] }))
}
