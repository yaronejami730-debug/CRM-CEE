import { ETAPES_BUREAU, etapeValide, nomEtape, rangEtape } from '../../supabase/functions/_shared/etapes'

// Étape du suivi du bureau, en couleur (même code couleur dans le CRM et l'app des dossiers) : « 3 · Attente vérif » sur fond rouge…
export default function EtapeChip({ etape, court }: { etape: string | null | undefined; court?: boolean }) {
  const e = etapeValide(etape)
  return <span className={`etape e-${e}`} title={ETAPES_BUREAU.find((x) => x.cle === e)?.aide}><i aria-hidden="true" />{court ? '' : `${rangEtape(e)} · `}{nomEtape(e)}</span>
}

/** Légende : les 7 étapes dans l'ordre, chacune avec sa couleur */
export function LegendeEtapes({ compte, actif, onChoisir }: { compte?: Record<string, number>; actif?: string; onChoisir?: (cle: string) => void }) {
  // Filtre de la liste (25/11/2026) : grille propre, étapes numérotées, compteur à droite, « Toutes » en premier.
  if (onChoisir) {
    const total = compte ? Object.values(compte).reduce((a, b) => a + b, 0) : 0
    return (
      <div className="etf" role="group" aria-label="Filtrer par étape du dossier">
        <button type="button" className={`etf-item${!actif ? ' actif' : ''}`} aria-pressed={!actif} onClick={() => onChoisir('')}>
          <span className="etf-num">∗</span><span className="etf-nom">Toutes les étapes</span>{compte ? <b className="etf-nb">{total}</b> : null}</button>
        {ETAPES_BUREAU.map((x, i) => {
          const n = compte?.[x.cle] ?? 0
          return <button key={x.cle} type="button" className={`etf-item e-${x.cle}${actif === x.cle ? ' actif' : ''}${compte && !n ? ' vide' : ''}`} aria-pressed={actif === x.cle} onClick={() => onChoisir(actif === x.cle ? '' : x.cle)} title={x.aide}>
            <span className="etf-num">{i + 1}</span><span className="etf-nom">{x.nom}</span>{compte ? <b className="etf-nb">{n}</b> : null}</button>
        })}
      </div>
    )
  }
  return (
    <div className="etapes-legende" role="group" aria-label="Étapes du dossier">
      {ETAPES_BUREAU.map((x) => <span key={x.cle} className={`etape e-${x.cle}`} title={x.aide}><i aria-hidden="true" />{x.nom}</span>)}
    </div>
  )
}
