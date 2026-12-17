import { useEffect, useRef } from 'react'

/** Couche plein écran (guide, appareil photo) fermée par le bouton ou le geste « retour » du téléphone (30/11/2026).
 *  À l'ouverture : une entrée d'historique (même adresse) ; « retour » la consomme et ferme la couche au lieu de quitter l'app.
 *  Fermée par ✕ / « J'ai compris » : l'entrée ajoutée est retirée (history.back), l'adresse ne change pas. */
export function useRetourFerme(ouvert: boolean, fermer: () => void) {
  const f = useRef(fermer)
  f.current = fermer
  useEffect(() => {
    if (!ouvert) return
    history.pushState({ ...(history.state as object | null), couche: true }, '')
    let parRetour = false
    const pop = () => { parRetour = true; f.current() }
    window.addEventListener('popstate', pop)
    return () => {
      window.removeEventListener('popstate', pop)
      if (!parRetour && (history.state as { couche?: boolean } | null)?.couche) history.back()
    }
  }, [ouvert])
}
