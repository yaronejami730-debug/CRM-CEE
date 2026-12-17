import { useEffect } from 'react'

/** 15/12/2026 (iPhone : « la barre d'en bas remonte, elle est au milieu ») : Safari iOS laisse les éléments fixés en bas au milieu de
 *  l'écran après la fermeture du clavier. Pendant la saisie la barre est cachée ; à la fermeture du clavier, on force Safari à la replacer. */
/** 16/12/2026 (iPhone : « ça ne marche pas » après le code d'accès) : un champ RETIRÉ de la page ou désactivé pendant qu'il a le curseur
 *  n'émet pas toujours « focusout » dans Safari. C'est le cas du code d'accès, envoyé tout seul au dernier chiffre : la classe restait posée
 *  et le menu du bas restait caché une fois entré dans l'app (constaté 3 fois sur 4 dans le moteur de Safari). Tant que la barre est cachée,
 *  on vérifie donc toutes les 300 ms qu'un champ utilisable a encore le curseur ; sinon on la remet. */
export function useBarreClavier() {
  useEffect(() => {
    const racine = document.documentElement
    const champ = (t: EventTarget | null) => t instanceof HTMLElement && t.isConnected && !(t as HTMLInputElement).disabled
      && t.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]),textarea,select,[contenteditable=true]')
    let veille = 0
    const montrer = () => {
      window.clearInterval(veille); veille = 0
      if (!racine.classList.contains('clavier-ouvert')) return
      racine.classList.remove('clavier-ouvert')
      window.scrollTo(window.scrollX, window.scrollY)   // recalcul des éléments fixés (Safari iOS)
    }
    const dedans = (e: FocusEvent) => {
      if (!champ(e.target)) return
      racine.classList.add('clavier-ouvert')
      if (!veille) veille = window.setInterval(() => { if (!champ(document.activeElement)) montrer() }, 300)
    }
    const dehors = () => { window.setTimeout(() => { if (!champ(document.activeElement)) montrer() }, 120) }
    const vv = window.visualViewport
    const recaler = () => { if (vv && vv.height >= window.innerHeight - 80) racine.classList.remove('clavier-ouvert') }
    document.addEventListener('focusin', dedans); document.addEventListener('focusout', dehors); vv?.addEventListener('resize', recaler)
    return () => { document.removeEventListener('focusin', dedans); document.removeEventListener('focusout', dehors); vv?.removeEventListener('resize', recaler); window.clearInterval(veille); racine.classList.remove('clavier-ouvert') }
  }, [])
}
