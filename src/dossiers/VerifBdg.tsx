// 16/12/2026 (propriétaire) : « Vérif BDG » au CRM, 3 boutons. Vert : les travaux peuvent commencer (le téléprospecteur le voit) ;
// orange : en attente, ne pas commencer les travaux ; rouge : bris de glace refusé (client pas assuré). Chaque choix part dans la cloche (SQL 162).
import { useState } from 'react'
import { supabase } from '../supabase'
import { annoncerBdg } from '../lib/bdgDirect'

export type VerifBdgValeur = 'ok' | 'assure_attente' | 'attente' | 'refuse'
// 16/12/2026 (propriétaire) : les termes de Réseau Glace
export const VERIF_BDG: Record<VerifBdgValeur, { ic: string; nom: string; court: string; aide: string }> = {
  // 16/12/2026 (SQL 166) : 4 états, comme chez Réseau Glace
  ok: { ic: '✅', nom: 'Client assuré BDG', court: 'Assuré · OK', aide: 'Les travaux peuvent démarrer' },
  assure_attente: { ic: '🟡', nom: 'Assuré BDG · attente de l’assurance', court: 'Assuré · attente', aide: 'Assuré, mais en attente de validation par l’assurance : ne pas démarrer les travaux' },
  attente: { ic: '⏳', nom: 'Vérif BDG en attente', court: 'Vérif en attente', aide: 'Pas encore de réponse : ne pas démarrer les travaux' },
  refuse: { ic: '❌', nom: 'Client non assuré BDG', court: 'Non assuré', aide: 'Pas de prise en charge bris de glace' },
}

export default function VerifBdg({ dossierId, valeur, onFait, compact }: { dossierId: string; valeur: VerifBdgValeur | null | undefined; onFait: () => void; compact?: boolean }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState('')
  const choisir = async (v: VerifBdgValeur) => {
    setBusy(true); setErr('')
    const { error } = await supabase.from('dossiers').update({ verif_bdg: valeur === v ? null : v }).eq('id', dossierId)
    if (error) setErr('Non enregistré (SQL 166 appliqué ?).'); else { annoncerBdg({ id: dossierId, v: valeur === v ? null : v }); onFait() }
    setBusy(false)
  }
  // 16/12/2026 (propriétaire) : en haut de la fiche, une seule ligne propre : 3 cases de même taille, chacune de sa couleur,
  // la case choisie pleine ; en dessous, en clair, ce que ça veut dire.
  if (compact) return (
    <div className="vbdg" role="group" aria-label="Vérif BDG">
      <span className="vbdg-t">Vérif BDG</span>
      <div className="vbdg-seg">
        {(Object.keys(VERIF_BDG) as VerifBdgValeur[]).map((k) => (
          <button key={k} type="button" className={`vbdg-b v-${k}${valeur === k ? ' actif' : ''}`} aria-pressed={valeur === k} disabled={busy} title={`${VERIF_BDG[k].nom} · ${VERIF_BDG[k].aide}`} onClick={() => void choisir(k)}>
            {VERIF_BDG[k].ic} {VERIF_BDG[k].court}</button>
        ))}
      </div>
      <small className={`vbdg-aide${valeur ? ` v-${valeur}` : ''}`}>{valeur ? <><b>{VERIF_BDG[valeur].nom}</b> · {VERIF_BDG[valeur].aide}</> : 'Pas encore renseignée'}</small>
      {err && <small className="error">{err}</small>}
    </div>
  )
  return (
    <div className={`verif-bdg${compact ? ' compact' : ''}`} role="group" aria-label="Vérif BDG">
      <span className="verif-bdg-t">Vérif BDG</span>
      {(Object.keys(VERIF_BDG) as VerifBdgValeur[]).map((k) => (
        <button key={k} type="button" className={`verif-bdg-b v-${k}${valeur === k ? ' actif' : ''}`} aria-pressed={valeur === k} disabled={busy} title={VERIF_BDG[k].aide} onClick={() => void choisir(k)}>
          {VERIF_BDG[k].ic} {VERIF_BDG[k].nom}<small>{VERIF_BDG[k].aide}</small></button>
      ))}
      {err && <small className="error">{err}</small>}
    </div>
  )
}

/** Bandeau en lecture seule (saisie, listes) */
export function VerifBdgBandeau({ valeur }: { valeur: VerifBdgValeur | null | undefined }) {
  if (!valeur) return null
  const v = VERIF_BDG[valeur]
  return <p className={`verif-bdg-bandeau v-${valeur}`} role="status">{v.ic} <b>{v.nom}</b> · {v.aide}</p>
}
