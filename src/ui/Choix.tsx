// 10/12/2026 (demande du propriétaire) : UN seul modèle de boutons de choix dans toute l'application (Oui / Non, Commande VSF / normale…).
// Gros boutons côte à côte, lisibles au doigt ; le choix fait se colore (vert pour oui, noir pour non, orange de la marque sinon).
// Sans `valeur` (null), ce sont de simples boutons d'action (par ex. « Oui, disponible » / « Non »).

export type Ton = 'oui' | 'non' | 'marque'
export interface OptionChoix<T extends string | boolean> {
  v: T; l: string; ton?: Ton; icone?: string; sous?: string
  /** 10/12/2026 (messagerie) : option grisée seule (ex. « Calibreur » tant qu'aucun calibreur n'a le véhicule), avec son explication au survol */
  off?: boolean; aide?: string
}

export function Choix<T extends string | boolean>({ options, valeur, onChange, disabled, label, compact, auto }: {
  options: OptionChoix<T>[]
  valeur?: T | null
  onChange: (v: T) => void
  disabled?: boolean
  label?: string
  compact?: boolean
  /** 10/12/2026 : plus de 3 options (ex. Équipe / Technicien / Calibreur / Les deux) → elles passent à la ligne au lieu de s'écraser sur téléphone */
  auto?: boolean
}) {
  return (
    <div className={`choix-g${compact ? ' compact' : ''}`} role="radiogroup" aria-label={label} style={{ gridTemplateColumns: auto ? 'repeat(auto-fit, minmax(120px, 1fr))' : `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => {
        const on = valeur != null && valeur === o.v
        return (
          <button key={String(o.v)} type="button" role="radio" aria-checked={on} disabled={disabled || o.off} title={o.aide}
            className={`choix-b ton-${o.ton ?? 'marque'}${on ? ' on' : ''}`} onClick={() => onChange(o.v)}>
            {(o.icone || on) && <span className="choix-i" aria-hidden="true">{on ? '✓' : o.icone}</span>}
            <span className="choix-t">{o.l}{o.sous && <small>{o.sous}</small>}</span>
          </button>
        )
      })}
    </div>
  )
}

/** Oui / Non, partout le même */
export function OuiNon<T extends string | boolean = 'oui' | 'non'>({ valeur, onChange, disabled, label, oui = 'Oui', non = 'Non', vOui = 'oui' as T, vNon = 'non' as T, compact }: {
  valeur?: T | null; onChange: (v: T) => void; disabled?: boolean; label?: string; oui?: string; non?: string; vOui?: T; vNon?: T; compact?: boolean
}) {
  return <Choix<T> label={label} valeur={valeur} onChange={onChange} disabled={disabled} compact={compact}
    options={[{ v: vOui, l: oui, ton: 'oui' }, { v: vNon, l: non, ton: 'non' }]} />
}
