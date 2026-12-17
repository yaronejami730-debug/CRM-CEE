import { useState } from 'react'
import { Link } from 'react-router-dom'

// « À traiter » (26/11/2026, SQL 119) : ce qui attend le bureau, le même que les relances envoyées à l'app de saisie toutes les 2 h.
// 02/12/2026 (tableau de bord réorganisé) : regroupé par type, 5 lignes par groupe, « Voir tout » pour le reste.
export interface LigneATraiter { dossier_id: string | null; lead_id: string | null; numero: string | null; client: string | null; quoi: string; texte: string; depuis: string }
const GROUPES: Record<string, { ic: string; titre: string }> = {
  a_appeler: { ic: '📞', titre: 'Clients à appeler pour fixer l’intervention' },
  rg_a_envoyer: { ic: '📄', titre: 'À envoyer à Réseau Glace' },
  reseauglace: { ic: '🏢', titre: 'Réseau Glace' },
  lead: { ic: '📣', titre: 'Leads' },
}
const ORDRE = ['a_appeler', 'rg_a_envoyer', 'reseauglace', 'lead']
const depuis = (iso: string) => { const h = (Date.now() - new Date(iso).getTime()) / 3600_000; return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} j` }

export default function ATraiter({ lignes }: { lignes: LigneATraiter[] | null }) {
  const [ouverts, setOuverts] = useState<Record<string, boolean>>({})
  if (!lignes || !lignes.length) return null
  const types = [...new Set(lignes.map((x) => x.quoi))].sort((a, b) => (ORDRE.indexOf(a) + 1 || 99) - (ORDRE.indexOf(b) + 1 || 99))
  return (
    <section className="panel db-panel at-panel" id="db-atraiter">
      <div className="db-tete"><h2>⏰ À traiter</h2><span className="db-compte">{lignes.length}</span></div>
      <div className="at-groupes">
        {types.map((t) => {
          const l = lignes.filter((x) => x.quoi === t).sort((a, b) => a.depuis.localeCompare(b.depuis)), g = GROUPES[t] ?? { ic: '•', titre: t }
          const vus = ouverts[t] ? l : l.slice(0, 5)
          return (
            <div key={t} className="at-groupe">
              <div className="at-g-tete"><span>{g.ic}</span><b>{g.titre}</b><span className="db-compte">{l.length}</span></div>
              <ul className="at-liste">
                {vus.map((x, i) => (
                  <li key={`${x.dossier_id ?? x.lead_id}-${i}`}>
                    <span className="at-corps">{x.dossier_id ? <Link to={`/dossiers/${x.dossier_id}`}><b>{x.client || x.numero}</b></Link> : <b>{x.client}</b>}{x.numero ? <small className="muted"> · {x.numero}</small> : null}</span>
                    <small className="muted">depuis {depuis(x.depuis)}</small>
                  </li>))}
              </ul>
              {l.length > 5 && <button type="button" className="db-voir" onClick={() => setOuverts((o) => ({ ...o, [t]: !o[t] }))}>{ouverts[t] ? 'Réduire' : `Voir les ${l.length}`}</button>}
            </div>)
        })}
      </div>
    </section>
  )
}
