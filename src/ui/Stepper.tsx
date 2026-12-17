import { ETAPES_BUREAU } from '../../supabase/functions/_shared/etapes'
import { STATUTS_DOSSIER, STATUTS_TECHNICIEN, STATUT_VERS_TECHNICIEN, statutIndex, type StatutDossier } from '../dossiers/types'

/** Avancement en % : parcours complet, ou parcours simplifié du technicien (`simple`). */
export const progressVue = (s: StatutDossier, simple?: boolean) =>
  simple ? Math.round(((STATUTS_TECHNICIEN.indexOf(STATUT_VERS_TECHNICIEN[s]) + 1) / STATUTS_TECHNICIEN.length) * 100)
    : Math.round(((statutIndex(s) + 1) / STATUTS_DOSSIER.length) * 100)

// Frise du parcours d'un dossier : étapes passées, étape en cours, étapes à venir. `simple` = vue du technicien.
export default function Stepper({ statut, simple }: { statut: StatutDossier; simple?: boolean }) {
  const list: readonly string[] = simple ? STATUTS_TECHNICIEN : STATUTS_DOSSIER
  const i = simple ? STATUTS_TECHNICIEN.indexOf(STATUT_VERS_TECHNICIEN[statut]) : statutIndex(statut)
  return (
    <ol className="stepper" aria-label={`Étape ${i + 1} sur ${list.length} : ${list[i] ?? statut}`}>
      {list.map((s, k) => (
        <li key={s} className={k < i ? 'done' : k === i ? 'now' : ''} aria-current={k === i ? 'step' : undefined}><span className="dot" /><span className="lbl">{s}</span></li>
      ))}
    </ol>
  )
}

/** Frise des étapes du dossier (bureau, 25/11/2026) : les 10 étapes du propriétaire, dans l'ordre (SQL 99) */
export function EtapesStepper({ etape }: { etape: string | null | undefined }) {
  const i = Math.max(0, ETAPES_BUREAU.findIndex((e) => e.cle === etape))
  return (
    <ol className="stepper etapes-stepper" aria-label={`Étape ${i + 1} sur ${ETAPES_BUREAU.length} : ${ETAPES_BUREAU[i]!.nom}`}>
      {ETAPES_BUREAU.map((e, k) => (
        <li key={e.cle} title={e.aide} className={`${k < i ? 'done' : k === i ? 'now' : ''} c-${e.cle}`} aria-current={k === i ? 'step' : undefined}><span className="dot" /><span className="lbl">{e.nom}</span></li>
      ))}
    </ol>
  )
}
