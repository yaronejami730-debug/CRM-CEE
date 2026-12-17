// 15/12/2026 (demande du propriétaire) : un beau calendrier partout (recrutement, rendez-vous, factures…) à la place du sélecteur
// de date du navigateur. Même valeur qu'un <input type="date"> (AAAA-MM-JJ) ou "datetime-local" (AAAA-MM-JJTHH:MM) : remplacement direct.
import { useEffect, useMemo, useRef, useState } from 'react'

const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
const JOURS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']
const deux = (n: number) => String(n).padStart(2, '0')
const iso = (a: number, m: number, j: number) => `${a}-${deux(m + 1)}-${deux(j)}`
const ISO = /^\d{4}-\d{2}-\d{2}$/
function aujourdhui(decalage = 0) { const d = new Date(); d.setDate(d.getDate() + decalage); return iso(d.getFullYear(), d.getMonth(), d.getDate()) }

/** « mar. 16 déc. 2026 » */
export function dateLisible(v: string): string {
  if (!ISO.test(v)) return ''
  const [a, m, j] = v.split('-').map(Number)
  return new Intl.DateTimeFormat('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(new Date(a!, m! - 1, j!))
}

interface Props {
  value: string; onChange: (v: string) => void
  min?: string; max?: string; disabled?: boolean; title?: string; id?: string
  'aria-label'?: string; placeholder?: string
}

export default function DateChamp({ value, onChange, min, max, disabled, title, id, placeholder, ...r }: Props) {
  const [ouvert, setOuvert] = useState(false)
  const racine = useRef<HTMLDivElement>(null)
  const base = ISO.test(value) ? value : ISO.test(min ?? '') && (min ?? '') > aujourdhui() ? min! : aujourdhui()
  const [vue, setVue] = useState(() => ({ a: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 }))
  useEffect(() => { if (ouvert) setVue({ a: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) - 1 }) }, [ouvert]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ouvert) return
    const dehors = (e: MouseEvent | TouchEvent) => { if (racine.current && !racine.current.contains(e.target as Node)) setOuvert(false) }
    const echap = (e: KeyboardEvent) => { if (e.key === 'Escape') setOuvert(false) }
    document.addEventListener('mousedown', dehors); document.addEventListener('touchstart', dehors); document.addEventListener('keydown', echap)
    return () => { document.removeEventListener('mousedown', dehors); document.removeEventListener('touchstart', dehors); document.removeEventListener('keydown', echap) }
  }, [ouvert])

  const permis = (v: string) => (!min || !ISO.test(min.slice(0, 10)) || v >= min.slice(0, 10)) && (!max || !ISO.test(max.slice(0, 10)) || v <= max.slice(0, 10))
  const cases = useMemo(() => {
    const premier = (new Date(vue.a, vue.m, 1).getDay() + 6) % 7   // lundi = 0
    const n = new Date(vue.a, vue.m + 1, 0).getDate()
    return [...Array(premier).fill(null), ...Array.from({ length: n }, (_, i) => iso(vue.a, vue.m, i + 1))] as (string | null)[]
  }, [vue])
  const bouger = (d: number) => setVue((v) => { const m = v.m + d; return { a: v.a + Math.floor(m / 12), m: ((m % 12) + 12) % 12 } })
  const choisir = (v: string) => { if (!permis(v)) return; onChange(v); setOuvert(false) }
  const auj = aujourdhui()

  return (
    <div className="dc" ref={racine}>
      <button type="button" id={id} className={`dc-champ${value ? '' : ' vide'}`} disabled={disabled} title={title} aria-label={r['aria-label']} aria-haspopup="dialog" aria-expanded={ouvert} onClick={() => setOuvert((o) => !o)}>
        <span aria-hidden="true">📅</span><span>{value ? dateLisible(value) : placeholder ?? 'Choisir une date'}</span>
      </button>
      {ouvert && <div className="dc-pop" role="dialog" aria-label={r['aria-label'] ?? 'Calendrier'}>
        <div className="dc-tete">
          <button type="button" className="dc-nav" aria-label="Mois précédent" onClick={() => bouger(-1)}>‹</button>
          <b>{MOIS[vue.m]} {vue.a}</b>
          <button type="button" className="dc-nav" aria-label="Mois suivant" onClick={() => bouger(1)}>›</button>
        </div>
        <div className="dc-grille">
          {JOURS.map((j, i) => <span key={`j${i}`} className="dc-jour-nom">{j}</span>)}
          {cases.map((c, i) => c === null ? <span key={`v${i}`} /> : (
            <button type="button" key={c} disabled={!permis(c)} onClick={() => choisir(c)}
              className={`dc-jour${c === value ? ' choisi' : ''}${c === auj ? ' auj' : ''}${[5, 6].includes(i % 7) ? ' we' : ''}`} aria-pressed={c === value} aria-label={dateLisible(c)}>
              {Number(c.slice(8))}
            </button>))}
        </div>
        <div className="dc-pied">
          {permis(auj) && <button type="button" onClick={() => choisir(auj)}>Aujourd’hui</button>}
          {permis(aujourdhui(1)) && <button type="button" onClick={() => choisir(aujourdhui(1))}>Demain</button>}
          {value && <button type="button" className="dc-effacer" onClick={() => { onChange(''); setOuvert(false) }}>Effacer</button>}
        </div>
      </div>}
    </div>
  )
}

/** Date + heure (valeur « AAAA-MM-JJTHH:MM », comme un input datetime-local). step en secondes (900 = toutes les 15 min). */
export function DateHeureChamp({ value, onChange, min, step = 900, disabled, debut = 7, fin = 21, ...r }: Omit<Props, 'max'> & { step?: number; debut?: number; fin?: number }) {
  const jour = value.slice(0, 10), heure = value.slice(11, 16)
  const pas = Math.max(5, Math.round(step / 60))
  const heures = useMemo(() => { const l: string[] = []; for (let m = debut * 60; m <= fin * 60; m += pas) l.push(`${deux(Math.floor(m / 60))}:${deux(m % 60)}`); return l }, [pas, debut, fin])
  const minJour = min?.slice(0, 10), minHeure = min && jour === minJour ? min.slice(11, 16) : ''
  const liste = heure && !heures.includes(heure) ? [...heures, heure].sort() : heures
  return (
    <div className="dc-dh">
      <DateChamp value={jour} min={minJour} disabled={disabled} aria-label={r['aria-label'] ? `${r['aria-label']} : jour` : 'Jour'} onChange={(j) => onChange(j ? `${j}T${heure || '09:00'}` : '')} />
      <select className="dc-heure" value={heure} disabled={disabled || !jour} aria-label="Heure" onChange={(e) => onChange(`${jour}T${e.target.value}`)}>
        {!heure && <option value="">Heure</option>}
        {liste.map((h) => <option key={h} value={h} disabled={!!minHeure && h < minHeure}>{h === '12:00' ? 'Midi' : h.replace(':', ' h ').replace(' h 00', ' h')}</option>)}
      </select>
    </div>
  )
}
