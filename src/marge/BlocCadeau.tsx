import { budgetCadeau, impactMoyenne, NOM_MODE, optionsCadeau, type ReglagesCadeau } from './cadeau'

// Onglet Marge (30/11/2026) : le cadeau client piloté par la marge (règle des 500 €). Le calcul en une ligne, le mode (normal / rattrapage),
// les cadeaux proposables (coût de référence ≤ cadeau max) et ceux hors d'atteinte (grisés, marge qui manque), l'impact sur la moyenne.
// Choisir un cadeau remplit le coût du cadeau (TTC, TVA non récupérée). Au-dessus du cadeau max : administrateur, avec confirmation.
const eur = (n: number) => `${n.toLocaleString('fr-FR', { maximumFractionDigits: 2 })} €`

export interface ChoixCadeau { id: string | null; cout: number; depassement?: { le: string } | null }

export default function BlocCadeau({ g, margeAvantCadeau, franchise, moyennes, choix, onChoix }: {
  g: ReglagesCadeau; margeAvantCadeau: number; franchise: number; moyennes: number[]; choix: ChoixCadeau; onChoix: (c: ChoixCadeau) => void
}) {
  const f = moyennes.slice(0, g.fenetreMoyenne)
  const moyenne = f.length ? f.reduce((s, x) => s + x, 0) / f.length : null
  const b = budgetCadeau(g, margeAvantCadeau, franchise, moyenne)
  const opts = optionsCadeau(g, b)
  const apres = b.margeReference - choix.cout
  const imp = impactMoyenne(moyennes, g.fenetreMoyenne, apres)
  const choisir = (id: string | null, cout: number) => {
    if (cout > b.cadeauMax + 1e-9) {
      const nouv = impactMoyenne(moyennes, g.fenetreMoyenne, b.margeReference - cout)
      if (!window.confirm(`Ce cadeau (${eur(cout)}) dépasse le cadeau max de ce dossier (${eur(b.cadeauMax)}).\nMoyenne des ${g.fenetreMoyenne} derniers dossiers : ${nouv.avant == null ? '—' : eur(nouv.avant)} → ${eur(nouv.apres)}.\nConfirmer le dépassement ?`)) return
      onChoix({ id, cout, depassement: { le: new Date().toISOString() } }); return
    }
    onChoix({ id, cout, depassement: null })
  }
  return (
    <div className="cad">
      <p className={`cad-mode ${b.mode.mode}`}><b>Mode {NOM_MODE[b.mode.mode]}</b>{moyenne != null && b.mode.mode !== 'normal'
        ? ` : moyenne à ${eur(Math.round(moyenne))} sur les ${f.length} derniers dossiers, cadeaux réduits pour revenir à ${eur(g.margeCible)}.`
        : moyenne != null ? ` : moyenne à ${eur(Math.round(moyenne))} sur les ${f.length} derniers dossiers.` : ' : pas encore de moyenne (aucun dossier posé chiffré).'}</p>
      <p className="cad-ligne">{b.ligne}</p>
      <div className="cad-grille">{opts.map((o) => {
        const actif = choix.id === o.cadeau.id
        return (
          <button key={o.cadeau.id} type="button" className={`cad-opt${o.proposable ? '' : ' hors'}${actif ? ' on' : ''}`} aria-pressed={actif}
            onClick={() => choisir(o.cadeau.id, o.cout)} >
            <b>{o.cadeau.nom}</b>
            <span>{eur(o.cout)} <small>TTC</small></span>
            <small>{o.proposable ? `reste ${eur(o.margeRestante)}` : Number.isFinite(o.manque) ? `il manque ${eur(o.manque)} de marge` : 'au-dessus de tous les plafonds'}</small>
            {o.gainPromo > 0 && <small className="cad-promo">promo en cours : + {eur(o.gainPromo)} de marge</small>}
          </button>)
      })}</div>
      <p className="cad-impact">{choix.id || choix.cout ? <>Cadeau : <b>{eur(choix.cout)}</b>{choix.depassement ? ' (dépassement confirmé par un administrateur)' : ''} · marge après cadeau <b>{eur(apres)}</b> · </> : 'Aucun cadeau choisi · '}
        Moyenne avant : {imp.avant == null ? '—' : eur(imp.avant)} → après : {eur(imp.apres)}</p>
      {(choix.id || choix.cout > 0) && <button type="button" className="mg-lien" onClick={() => onChoix({ id: null, cout: 0, depassement: null })}>Retirer le cadeau</button>}
    </div>
  )
}
