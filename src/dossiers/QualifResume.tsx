// 17/12/2026 (Eco Habitat) : réponses de qualification de la saisie (SQL 171), en lecture, sur la fiche du dossier.
import { CATEGORIE_LABEL, lireQualif, resume, type Zone } from '../../supabase/functions/_shared/cee'
import type { Dossier } from './types'

export default function QualifResume({ d }: { d: Dossier }) {
  const x = d as Dossier & { qualif?: unknown; zone_revenus?: Zone | null; categorie_revenus?: keyof typeof CATEGORIE_LABEL | null }
  if (!x.qualif) return <p className="muted">Pas de questionnaire rempli à la saisie pour ce dossier.</p>
  const r = resume(lireQualif(x.qualif), x.zone_revenus ?? null)
  const cat = r.categorie ?? x.categorie_revenus ?? null
  return (
    <div className={`qc-res${r.blocages.length ? ' ko' : cat ? ` cat-${cat}` : ''}`}>
      {cat && <p className="qc-fiche"><b>{CATEGORIE_LABEL[cat]}</b></p>}
      {r.texte.split('\n').map((l, i) => <p key={i} className="small">{l}</p>)}
    </div>
  )
}
