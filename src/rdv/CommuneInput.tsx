import { useEffect, useRef, useState } from 'react'

// Lieu du sinistre (24/11/2026) : une ville ou un code postal, avec autocomplétion des communes (Géoplateforme IGN, gratuite, sans clé).
export interface Commune { label: string; insee: string | null }
interface Prop { label: string; insee: string }

export async function suggererCommunes(q: string, limit = 6): Promise<Prop[]> {
  const r = await fetch(`https://data.geopf.fr/geocodage/search?limit=${limit}&autocomplete=1&type=municipality&q=${encodeURIComponent(q)}`)
  if (!r.ok) return []
  const fs = ((await r.json()) as { features?: { properties: { name?: string; city?: string; postcode?: string; citycode?: string } }[] }).features ?? []
  const vus = new Set<string>()
  return fs.map((f) => ({ label: `${f.properties.name ?? f.properties.city ?? ''}${f.properties.postcode ? ` (${f.properties.postcode})` : ''}`, insee: f.properties.citycode ?? '' }))
    .filter((p) => p.label && !vus.has(p.label) && vus.add(p.label))
}

export default function CommuneInput({ value, onChange, label = 'Où s’est passé le sinistre ?', disabled, requis, aide }: {
  value: string; onChange: (c: Commune) => void; label?: string; disabled?: boolean; requis?: boolean; aide?: string
}) {
  const [liste, setListe] = useState<Prop[]>([])
  const [open, setOpen] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout>>()
  useEffect(() => () => clearTimeout(timer.current), [])
  function taper(v: string) {
    onChange({ label: v, insee: null })
    clearTimeout(timer.current)
    if (v.trim().length < 2) { setListe([]); setOpen(false); return }
    timer.current = setTimeout(() => { suggererCommunes(v.trim()).then((l) => { setListe(l); setOpen(l.length > 0) }).catch(() => setListe([])) }, 200)
  }
  return (
    <label className="adresse-in">{label}{requis ? ' *' : ''}
      {aide && <span className="muted small" style={{ display: 'block', fontWeight: 400 }}>{aide}</span>}
      <input value={value} autoComplete="off" disabled={disabled} inputMode="search" placeholder="Ville ou code postal (ex. Meaux, 77100)"
        onChange={(e) => taper(e.target.value)} onBlur={() => setTimeout(() => setOpen(false), 150)} onFocus={() => liste.length && setOpen(true)} />
      {open && <ul className="sugg" role="listbox">{liste.map((l) => (
        <li key={`${l.insee}${l.label}`}><button type="button" role="option" aria-selected="false" onMouseDown={(e) => e.preventDefault()}
          onClick={() => { onChange({ label: l.label, insee: l.insee || null }); setOpen(false) }}>{l.label}</button></li>))}</ul>}
    </label>)
}
