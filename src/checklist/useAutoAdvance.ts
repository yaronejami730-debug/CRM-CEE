import { useEffect, useRef } from 'react'
import { autoTarget } from '../dossiers/autoStatus'
import { advanceStatus } from '../dossiers/statusApi'
import type { Dossier, Role } from '../dossiers/types'
import { targetStatut, type PhaseState, type Template } from './engine'

/**
 * Le statut avance quand la phase de checklist est validée (règles `statusRules` du modèle). La base vérifie les photos : on attend donc que tout soit envoyé
 * (`pending` = éléments encore dans la file locale). Un refus du serveur n'est pas rejoué en boucle.
 */
export function useAutoAdvance(d: Dossier, tpl: Template, phases: PhaseState[], role: Role, loaded: boolean, pending: number, onChange: () => void) {
  const tried = useRef('')
  useEffect(() => {
    if (!loaded || pending > 0 || !navigator.onLine) return
    const t = autoTarget(role, targetStatut(tpl, d, phases), d.statut)
    if (!t) return
    const sig = `${d.id}:${d.statut}:${t}`
    if (tried.current === sig) return
    tried.current = sig
    advanceStatus(d.id, t).then((e) => { if (!e) onChange() })
  }, [d, tpl, phases, role, loaded, pending, onChange])
}
