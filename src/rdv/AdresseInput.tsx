import { useEffect, useRef, useState } from 'react'
import { MeteoParkings, type Lieu } from '../vendor'

// Autocomplétion d'adresse : Base Adresse Nationale (Géoplateforme IGN, gratuite, sans clé). La même API que MeteoParkings.geocoderAdresse,
// avec 5 propositions au lieu d'une pour l'autocomplétion.
export async function suggererAdresses(q: string, limit = 5): Promise<Lieu[]> {
  const r = await fetch(`https://data.geopf.fr/geocodage/search?limit=${limit}&autocomplete=1&q=${encodeURIComponent(q)}`)
  if (!r.ok) return []
  const fs = ((await r.json()) as { features?: { geometry: { coordinates: [number, number] }; properties: { label: string; postcode?: string; city?: string; citycode?: string; score?: number } }[] }).features ?? []
  return fs.map((f) => ({ lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0], label: f.properties.label, codePostal: f.properties.postcode, commune: f.properties.city, codeInsee: f.properties.citycode, score: f.properties.score }))
}

/** Géocode une adresse saisie à la main (premier résultat) avec le moteur fourni. */
export const geocoder = (adresse: string) => MeteoParkings.geocoderAdresse(adresse)

export interface AdresseChoisie { adresse: string; lat: number | null; lon: number | null; insee: string | null; commune: string | null; codePostal: string | null }

export default function AdresseInput({ value, onChange, label = 'Adresse d’intervention', geo }: {
  value: string; onChange: (a: AdresseChoisie) => void; label?: string; geo?: boolean | null
}) {
  const [liste, setListe] = useState<Lieu[]>([])
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])

  function taper(v: string) {
    // texte modifié à la main : la position n'est plus garantie tant qu'une proposition n'est pas choisie
    onChange({ adresse: v, lat: null, lon: null, insee: null, commune: null, codePostal: null })
    clearTimeout(timer.current)
    if (v.trim().length < 4) { setListe([]); setOpen(false); return }
    timer.current = setTimeout(() => { suggererAdresses(v.trim()).then((l) => { setListe(l); setOpen(l.length > 0) }).catch(() => setListe([])) }, 250)
  }
  return (
    <label className="adresse-in">{label}
      <input value={value} autoComplete="off" onChange={(e) => taper(e.target.value)} onBlur={() => setTimeout(() => setOpen(false), 150)} onFocus={() => liste.length && setOpen(true)} placeholder="Ex. 12 rue de la République, 77100 Meaux" />
      {open && <ul className="sugg" role="listbox">{liste.map((l) => (
        <li key={`${l.lat},${l.lon},${l.label}`}><button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()}
          onClick={() => { onChange({ adresse: l.label, lat: l.lat, lon: l.lon, insee: l.codeInsee ?? null, commune: l.commune ?? null, codePostal: l.codePostal ?? null }); setOpen(false) }}>{l.label}</button></li>))}</ul>}
      {geo === true && <small className="okmsg">✓ Adresse localisée</small>}
      {geo === false && value.trim().length > 3 && <small className="hint">Choisis une proposition pour localiser l’adresse (météo, prix, parking).</small>}
    </label>)
}
