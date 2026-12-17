import { useState } from 'react'

/** 15/12/2026 (demande du propriétaire) : deux vues des dossiers à envoyer à Réseau Glace, au CRM comme dans la saisie.
 *  « Regroupés » : ils remontent tous en haut (complets d'abord). « À leur place » : la liste garde son ordre, les lignes restent en couleur.
 *  Le choix est gardé sur l'appareil. */
export type VueRG = 'groupee' | 'normale'
const CLE = 'vue_rg'
export function useVueRG(): [VueRG, (v: VueRG) => void] {
  const [v, setV] = useState<VueRG>(() => { try { return localStorage.getItem(CLE) === 'normale' ? 'normale' : 'groupee' } catch { return 'groupee' } })
  return [v, (x) => { setV(x); try { localStorage.setItem(CLE, x) } catch { /* navigation privée */ } }]
}

export function ChoixVueRG({ vue, onChange }: { vue: VueRG; onChange: (v: VueRG) => void }) {
  return (
    <div className="vue-rg" role="group" aria-label="Affichage des dossiers à envoyer à Réseau Glace">
      <span className="muted small">Réseau Glace :</span>
      <button type="button" className={vue === 'groupee' ? 'on' : ''} aria-pressed={vue === 'groupee'} onClick={() => onChange('groupee')}>Regroupés en haut</button>
      <button type="button" className={vue === 'normale' ? 'on' : ''} aria-pressed={vue === 'normale'} onClick={() => onChange('normale')}>À leur place</button>
    </div>
  )
}
