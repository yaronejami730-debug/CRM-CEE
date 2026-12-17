import { useMemo, useState } from 'react'
import { ELEMENTS_COURANTS, GROUPES_ELEMENTS } from '../../supabase/functions/_shared/elements'

// Choix des éléments endommagés (libellés Réseauglass), plusieurs possibles : les plus courants d'abord, une recherche, puis tous les groupes.
const sansAccent = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Libellé court d'un élément courant : « Vitre porte latérale avant - [Gauche] » → « Vitre avant gauche » */
const court = (e: string) => e.replace('Vitre porte latérale ', 'Vitre ').replace(/ - \[(.*)\]/, (_, c: string) => ' ' + c.toLowerCase())

export default function ElementsPicker({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) {
  const [q, setQ] = useState('')
  const basculer = (e: string) => onChange(value.includes(e) ? value.filter((x) => x !== e) : [...value, e])
  const trouves = useMemo(() => {
    const t = sansAccent(q.trim())
    return t.length < 2 ? null : GROUPES_ELEMENTS.flatMap((g) => g.elements).filter((e) => sansAccent(e).includes(t))
  }, [q])
  const caseDe = (e: string) => (
    <label key={e} className="el-case"><input type="checkbox" checked={value.includes(e)} disabled={disabled} onChange={() => basculer(e)} /><span>{e}</span></label>
  )
  return (
    <div className="el-picker">
      {value.length > 0 && <div className="el-choisis">{value.map((e) => <button key={e} type="button" className="chip" disabled={disabled} onClick={() => basculer(e)} title="Retirer">{e} ✕</button>)}</div>}
      {/* Les plus courants : un geste, sans défiler (23/11/2026). Le reste (toit, phares, rétroviseurs…) est replié. */}
      <div className="el-rapides">{ELEMENTS_COURANTS.map((e) => (
        <button key={e} type="button" className={`el-rapide${value.includes(e) ? ' on' : ''}`} aria-pressed={value.includes(e)} disabled={disabled} onClick={() => basculer(e)}>{court(e)}</button>))}</div>
      <details className="el-autres">
        <summary>Autre élément <span className="muted small">(custode, toit, phare, rétroviseur…)</span></summary>
        <input type="search" value={q} placeholder="Rechercher : triangle, custode, phare, rétroviseur…" disabled={disabled} onChange={(ev) => setQ(ev.target.value)} aria-label="Rechercher un élément" />
        {trouves ? (trouves.length ? trouves.map((e) => caseDe(e)) : <p className="muted small">Aucun élément ne correspond.</p>)
          : GROUPES_ELEMENTS.map((g) => (
            <details key={g.titre} className="el-groupe"><summary>{g.titre} <span className="muted small">({g.elements.filter((e) => value.includes(e)).length || g.elements.length})</span></summary>
              {g.elements.map((e) => caseDe(e))}</details>))}
      </details>
    </div>
  )
}
